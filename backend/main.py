"""PulseCore backend v2 - read-only metrics + 48h history.

Security model (strictly read-only):
- GET-only API, no write endpoints, no command execution surface
- subprocess restricted to read-only queries: `docker ps -a`,
  `docker stats --no-stream`, `systemctl is-active`
- process listing exposes pid/name/user/resource usage only (no cmdline)
- GET /analyze additionally makes one outbound LLM call (key from
  backend/.env, rate-limited); still no local write surface

Everything deployment-specific (systemd units to watch, AI endpoint,
server background for the AI) is read from environment variables or
backend/.env; see backend/.env.example.

A background collector thread samples every 60s, caches the snapshot in
memory (so /metrics responds in milliseconds) and persists numeric series
into SQLite for 48 hours. Replay serves up to 6 hours.
"""
import json
import os
import platform
import re
import sqlite3
import subprocess
import threading
import time
import traceback
import urllib.error
import urllib.request
from contextlib import asynccontextmanager
from datetime import datetime

import psutil
from fastapi import FastAPI, Query, Request
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.path.join(BASE_DIR, "data", "pulsecore.db")

INTERVAL = 60               # seconds between samples
RETENTION = 48 * 3600       # keep 48h of raw samples
# Replay duration and time bucket in seconds. Keep original timestamps for /frame.
WINDOWS = {"30m": (1800, 60), "2h": (7200, 120), "6h": (21600, 300)}

def _load_dotenv(path):
    """Minimal KEY=VALUE loader; real environment variables take precedence."""
    try:
        with open(path, encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                key, val = line.split("=", 1)
                os.environ.setdefault(key.strip(), val.strip())
    except OSError:
        pass

_load_dotenv(os.path.join(BASE_DIR, ".env"))

def _env_list(name):
    return [item.strip() for item in os.environ.get(name, "").split(",") if item.strip()]


# systemd units shown in the service panel, e.g. PULSECORE_SERVICES=nginx,docker
SYSTEMD_SERVICES = _env_list("PULSECORE_SERVICES")
DOCKER_TIMEOUT = 6

_cache: dict = {}
_lock = threading.Lock()


# ---------------------------------------------------------------- sysinfo

def _sysinfo():
    cpu_model = ""
    try:
        with open("/proc/cpuinfo", encoding="utf-8", errors="replace") as f:
            for line in f:
                if line.startswith("model name"):
                    cpu_model = line.split(":", 1)[1].strip()
                    break
    except OSError:
        pass
    os_pretty = ""
    try:
        with open("/etc/os-release", encoding="utf-8") as f:
            for line in f:
                if line.startswith("PRETTY_NAME="):
                    os_pretty = line.split("=", 1)[1].strip().strip('"')
                    break
    except OSError:
        pass
    return {
        "hostname": platform.node(),
        "os": os_pretty or platform.platform(),
        "kernel": platform.release(),
        "cpu_model": cpu_model,
        "cores": psutil.cpu_count(logical=True),
    }


SYSINFO = _sysinfo()


# ---------------------------------------------------------------- helpers

_SIZE_UNITS = {
    "B": 1, "KiB": 1024, "MiB": 1024 ** 2, "GiB": 1024 ** 3, "TiB": 1024 ** 4,
    "kB": 1000, "KB": 1000, "MB": 1000 ** 2, "GB": 1000 ** 3, "TB": 1000 ** 4,
}


def _parse_size(s):
    s = s.strip()
    for unit in sorted(_SIZE_UNITS, key=len, reverse=True):
        if s.endswith(unit):
            try:
                return int(float(s[: -len(unit)]) * _SIZE_UNITS[unit])
            except ValueError:
                return None
    try:
        return int(float(s))
    except ValueError:
        return None


def _pct(s):
    try:
        return float(str(s).rstrip("%"))
    except (ValueError, TypeError):
        return None


def _systemd():
    result = {}
    for svc in SYSTEMD_SERVICES:
        try:
            r = subprocess.run(
                ["systemctl", "is-active", svc],
                capture_output=True, text=True, timeout=5,
            )
            result[svc] = r.stdout.strip() or "unknown"
        except Exception as exc:  # noqa: BLE001
            result[svc] = f"error: {exc}"
    return result


def _docker():
    """Read-only listing: `docker ps -a` + `docker stats --no-stream`."""
    try:
        out = subprocess.run(
            ["docker", "ps", "-a", "--format", "{{json .}}"],
            capture_output=True, text=True, timeout=DOCKER_TIMEOUT,
        )
        out.check_returncode()
        containers = []
        for line in out.stdout.splitlines():
            line = line.strip()
            if not line:
                continue
            c = json.loads(line)
            containers.append({
                "name": c.get("Names", ""),
                "image": c.get("Image", ""),
                "state": c.get("State", ""),
                "status": c.get("Status", ""),
                "cpu_percent": None,
                "mem_usage": None,
                "mem_limit": None,
                "mem_percent": None,
            })
    except Exception as exc:  # noqa: BLE001
        return {"error": str(exc)}

    try:
        out = subprocess.run(
            ["docker", "stats", "--no-stream", "--format", "{{json .}}"],
            capture_output=True, text=True, timeout=DOCKER_TIMEOUT,
        )
        stats = {}
        for line in out.stdout.splitlines():
            line = line.strip()
            if line:
                s = json.loads(line)
                stats[s.get("Name", "")] = s
        for c in containers:
            s = stats.get(c["name"])
            if not s:
                continue
            c["cpu_percent"] = _pct(s.get("CPUPerc"))
            c["mem_percent"] = _pct(s.get("MemPerc"))
            usage = (s.get("MemUsage") or "").split("/")
            if len(usage) == 2:
                c["mem_usage"] = _parse_size(usage[0])
                c["mem_limit"] = _parse_size(usage[1])
    except Exception:  # noqa: BLE001 - stats optional
        pass
    return containers


def _processes(limit=10):
    """Top processes by memory. No cmdline - avoid leaking secrets in args."""
    procs = []
    for p in psutil.process_iter(["pid", "name", "username", "memory_percent", "cpu_percent"]):
        info = p.info
        if not info.get("name"):
            continue
        procs.append({
            "pid": info["pid"],
            "name": info["name"],
            "user": info.get("username") or "?",
            "mem": round(info.get("memory_percent") or 0.0, 1),
            "cpu": round(info.get("cpu_percent") or 0.0, 1),
        })
    procs.sort(key=lambda x: x["mem"], reverse=True)
    return procs[:limit]


def _tcp_stats():
    stats = {"established": 0, "listen": 0, "time_wait": 0, "close_wait": 0, "others": 0, "total": 0}
    listen_ports: dict = {}
    try:
        for c in psutil.net_connections(kind="inet"):
            stats["total"] += 1
            st = c.status
            if st == psutil.CONN_ESTABLISHED:
                stats["established"] += 1
            elif st == psutil.CONN_LISTEN:
                stats["listen"] += 1
                if c.laddr:
                    pname = "-"
                    if c.pid:
                        try:
                            pname = psutil.Process(c.pid).name()
                        except Exception:  # noqa: BLE001 - process owned by other user
                            pname = "-"
                    key = (c.laddr.port, pname)
                    listen_ports[key] = listen_ports.get(key, 0) + 1
            elif st == psutil.CONN_TIME_WAIT:
                stats["time_wait"] += 1
            elif st == psutil.CONN_CLOSE_WAIT:
                stats["close_wait"] += 1
            else:
                stats["others"] += 1
    except Exception as exc:  # noqa: BLE001
        stats["error"] = str(exc)
    stats["listen_ports"] = [
        {"port": p, "proc": n, "count": cnt}
        for (p, n), cnt in sorted(listen_ports.items())
    ]
    return stats


# ---------------------------------------------------------------- storage

def _db_conn():
    os.makedirs(os.path.dirname(DB_PATH), exist_ok=True)
    conn = sqlite3.connect(DB_PATH, timeout=10)
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA synchronous=NORMAL")
    return conn


def _init_db():
    conn = _db_conn()
    conn.execute(
        """CREATE TABLE IF NOT EXISTS samples(
               ts REAL PRIMARY KEY,
               cpu REAL, mem_pct REAL, mem_used INTEGER, swap_pct REAL, disk_pct REAL,
               net_in REAL, net_out REAL, load1 REAL, disk_r REAL, disk_w REAL)"""
    )
    conn.execute("CREATE TABLE IF NOT EXISTS frames(ts REAL PRIMARY KEY, body TEXT, events TEXT)")
    conn.commit()
    return conn


# ---------------------------------------------------------------- collector

def _sample_once(conn, prev):
    now = time.time()
    dt = now - prev["ts"]

    per = psutil.cpu_percent(None, percpu=True)
    cpu = sum(per) / len(per) if per else 0.0

    vm = psutil.virtual_memory()
    sm = psutil.swap_memory()
    du = psutil.disk_usage("/")
    load1, load5, load15 = os.getloadavg()

    net = psutil.net_io_counters()
    dio = psutil.disk_io_counters()
    ok_dt = dt >= 1  # too-short deltas yield meaningless rates
    net_in = max(0.0, (net.bytes_recv - prev["net_recv"]) / dt) if ok_dt else 0.0
    net_out = max(0.0, (net.bytes_sent - prev["net_sent"]) / dt) if ok_dt else 0.0
    disk_r = max(0.0, (dio.read_bytes - prev["disk_r"]) / dt) if ok_dt else 0.0
    disk_w = max(0.0, (dio.write_bytes - prev["disk_w"]) / dt) if ok_dt else 0.0

    prev.update(ts=now, net_sent=net.bytes_sent, net_recv=net.bytes_recv,
                disk_r=dio.read_bytes, disk_w=dio.write_bytes)

    snapshot = {
        "ts": now,
        "sample_interval": INTERVAL,
        "retention_hours": RETENTION // 3600,
        "time": datetime.now().astimezone().strftime("%Y-%m-%d %H:%M:%S"),
        "uptime_seconds": int(now - psutil.boot_time()),
        "sysinfo": SYSINFO,
        "cpu": {
            "percent": round(cpu, 1),
            "per_core": [round(x, 1) for x in per],
            "cores": psutil.cpu_count(logical=True),
        },
        "load": {"1m": round(load1, 2), "5m": round(load5, 2), "15m": round(load15, 2)},
        "memory": {"total": vm.total, "used": vm.used, "available": vm.available,
                   "percent": round(vm.percent, 1)},
        "swap": {"total": sm.total, "used": sm.used, "percent": round(sm.percent, 1)},
        "disk": {"total": du.total, "used": du.used, "free": du.free,
                 "percent": round(du.percent, 1)},
        "network": {"bytes_sent": net.bytes_sent, "bytes_recv": net.bytes_recv,
                    "sent_rate": round(net_out, 1), "recv_rate": round(net_in, 1)},
        "disk_io": {"read_rate": round(disk_r, 1), "write_rate": round(disk_w, 1),
                    "read_bytes": dio.read_bytes, "write_bytes": dio.write_bytes},
        "tcp": _tcp_stats(),
        "processes": _processes(),
        "docker": _docker(),
        "systemd": _systemd(),
    }
    states = dict(snapshot["systemd"])
    if isinstance(snapshot["docker"], list):
        states.update({"Docker " + c["name"]: c["state"] for c in snapshot["docker"]})
    old = prev.get("states", states)
    events = [f"{k} → {states.get(k, '已移除')}" for k in sorted(old.keys() | states.keys())
              if states.get(k) != old.get(k)]
    with conn:
        conn.execute(
            "INSERT OR REPLACE INTO samples VALUES (?,?,?,?,?,?,?,?,?,?,?)",
            (now, round(cpu, 1), round(vm.percent, 1), vm.used, round(sm.percent, 1),
             round(du.percent, 1), round(net_in, 1), round(net_out, 1),
             round(load1, 2), round(disk_r, 1), round(disk_w, 1)),
        )
        conn.execute("DELETE FROM samples WHERE ts < ?", (now - RETENTION,))
        conn.execute("INSERT OR REPLACE INTO frames VALUES (?,?,?)",
                     (now, json.dumps(snapshot), json.dumps(events)))
        conn.execute("DELETE FROM frames WHERE ts < ?", (now - RETENTION,))
    prev["states"] = states
    with _lock:
        _cache.clear()
        _cache.update(snapshot)


def _collector():
    conn = _init_db()
    # warm up baselines so the first sample has sane counter deltas
    psutil.cpu_percent(None, percpu=True)
    net = psutil.net_io_counters()
    dio = psutil.disk_io_counters()
    prev = {
        "ts": time.time(),
        "net_sent": net.bytes_sent,
        "net_recv": net.bytes_recv,
        "disk_r": dio.read_bytes,
        "disk_w": dio.write_bytes,
    }
    while True:
        start = time.monotonic()
        try:
            _sample_once(conn, prev)
        except Exception:  # noqa: BLE001 - keep the loop alive
            traceback.print_exc()
        time.sleep(max(1, INTERVAL - (time.monotonic() - start)))


# ---------------------------------------------------------------- API

@asynccontextmanager
async def lifespan(_app):
    threading.Thread(target=_collector, daemon=True, name="collector").start()
    yield


app = FastAPI(title="PulseCore", docs_url=None, redoc_url=None,
              openapi_url=None, lifespan=lifespan)
# Multi-hour history is highly repetitive. Avoid compressing small polls.
app.add_middleware(GZipMiddleware, minimum_size=4096, compresslevel=3)


@app.get("/metrics")
def metrics():
    with _lock:
        data = dict(_cache)
    if not data:
        return JSONResponse(status_code=503, content={"error": "warming up, retry in a few seconds"})
    return data


def _frame(ts):
    conn = _db_conn()
    try:
        row = conn.execute("SELECT body FROM frames WHERE ts=? AND ts>=?",
                           (ts, time.time() - RETENTION)).fetchone()
        return json.loads(row[0]) if row else None
    finally:
        conn.close()


@app.get("/frame")
def frame(ts: float):
    return _frame(ts) or JSONResponse(status_code=404, content={"error": "没有此时刻的快照"})


def _replay_points(rows, step):
    """Last real sample per bucket plus peaks, changes and both sides of gaps."""
    if not rows:
        return []
    keys = ("ts", "cpu", "mem", "swap", "disk", "net_in", "net_out", "load1", "disk_r", "disk_w")
    buckets, peaks = {}, {}
    points = []
    keep = {0}
    for i, row in enumerate(rows):
        p = dict(zip(keys, row))
        p["events"] = json.loads(row[10]) if row[10] else None
        buckets[int(p["ts"] // step)] = i
        if p["events"]:
            keep.add(i)
        if i:
            prev = points[-1]
            if p["ts"] - prev["ts"] > INTERVAL * 1.5:
                p["gap"] = True
                keep.update((i - 1, i))
            else:
                for k in ("cpu", "mem", "swap", "disk"):
                    if p[k] is None or prev[k] is None:
                        continue
                    if abs(p[k] - prev[k]) >= (30 if k == "cpu" else 10):
                        p.setdefault("changes", {})[k] = prev[k]
                        keep.add(i)
        points.append(p)
        for k in keys[1:]:
            if p[k] is not None and (k not in peaks or p[k] > points[peaks[k]][k]):
                peaks[k] = i
    keep.update(buckets.values())
    keep.update(peaks.values())
    return [points[i] for i in sorted(keep)]


@app.get("/history")
def history(window: str = Query("30m"), after: float = 0, include_live: bool = False):
    if window not in WINDOWS:
        return JSONResponse(status_code=400,
                            content={"error": "invalid window, use one of: " + ", ".join(WINDOWS)})
    secs, step = WINDOWS[window]
    # Anchor the curve and live panel to the same committed sample.
    with _lock:
        snapshot = dict(_cache)
    if include_live and not snapshot:
        return JSONResponse(status_code=503, content={"error": "warming up"})
    end = snapshot["ts"] if include_live else time.time()
    conn = _db_conn()
    try:
        rows = conn.execute(
            "SELECT ts, cpu, mem_pct, swap_pct, disk_pct, net_in, net_out, load1, disk_r, disk_w, events "
            "FROM samples LEFT JOIN frames USING(ts) WHERE ts >= ? AND ts <= ? AND ts > ? ORDER BY ts",
            (end - secs, end, after),
        ).fetchall()
    finally:
        conn.close()
    points = _replay_points(rows, step)
    return {
        "window": window,
        "count": len(points),
        "step_seconds": step,
        "points": points,
        **({"live": snapshot} if include_live else {}),
    }


# ---------------------------------------------------------------- AI analyze

# GET /analyze turns the in-memory snapshot into a one-shot Chinese status
# analysis via an OpenAI-compatible relay. The upstream key lives only in
# backend/.env (PULSECORE_AI_KEY) and never reaches the frontend; this API
# stays GET-only and writes nothing locally.

AI_TIMEOUT = 40            # seconds allowed for the upstream LLM call

RATE_PER_IP_HOUR = 20      # max requests per IP in a rolling hour
RATE_MIN_INTERVAL = 5      # min seconds between requests from the same IP
RATE_GLOBAL_DAILY = 200    # global daily cap (counters reset on restart)

_rl_lock = threading.Lock()
_rl_hits: dict = {}                    # ip -> [request timestamps, rolling hour]
_rl_day = {"day": -1, "count": 0}      # global daily counter


# Optional: without all three the AI panel reports that AI is not configured.
AI_API_BASE = os.environ.get("AI_API_BASE", "").rstrip("/")
AI_MODEL = os.environ.get("AI_MODEL", "")
AI_API_KEY = os.environ.get("PULSECORE_AI_KEY", "")
AI_REASONING_EFFORT = os.environ.get("AI_REASONING_EFFORT", "medium")
# Optional text file describing this machine's services and what is normal
# for it; its content is given to the model as server background.
AI_CONTEXT_FILE = os.environ.get("PULSECORE_AI_CONTEXT_FILE", "")

AI_FORMAT_RULES = """输出格式（严格遵守，不要输出格式以外的内容）：
1. 第一行以【正常】【需关注】【异常】三者之一开头，后面紧跟一句总体结论。
2. 然后依次输出三个二级标题章节，顺序固定。标题行只写标题本身，不要在标题后加冒号或说明文字：
   - ## 概览：CPU、内存、磁盘、网络和服务的整体情况，一到两句话。
   - ## 需要关注：偏离常态或值得留意的点，用无序列表，每条一句话，关键数字加粗；没有就只写“暂无异常，各项指标处于常态。”
   - ## 建议：可执行的下一步，用无序列表；没有就只写“无需处理，保持观察。”
3. 等级判定：【正常】各项指标处于常态且服务全部运行；【需关注】有偏离常态的迹象但尚未影响服务；【异常】服务停止或失败、资源接近耗尽、出现错误。一切正常就给【正常】，不要为了显得有用而抬高等级或编造问题。
4. 判定依据：指标要与 24 小时均值对比，明显偏高才值得指出；服务器背景里说明属于常态的情况不要当作告警。
5. 只使用二级标题、无序列表和加粗三种 Markdown 语法，不要使用表格、代码块、链接或 HTML。
6. 篇幅：第一行结论不超过 40 字；概览不超过两句；需要关注不超过 3 条，建议不超过 2 条，每条不超过 30 字。"""


def _ai_context():
    """Server background from AI_CONTEXT_FILE, or a one-line placeholder."""
    try:
        with open(AI_CONTEXT_FILE, encoding="utf-8") as f:
            text = f.read().strip()
        if text:
            return text
    except OSError:
        pass
    return "个人服务器，运行 Nginx 与若干自托管服务；未提供更详细的背景。"


AI_SYSTEM_PROMPT = (
    "你是一名运维助手，负责解读一台服务器的实时监控快照，用中文给出简明分析，输出使用 Markdown。\n\n"
    "服务器背景：\n" + _ai_context() + "\n\n" + AI_FORMAT_RULES
)

# Leading level tag of an answer; brackets, bold markers and colons are tolerated.
_AI_LEVEL = re.compile(r"^[\s*#]*[【\[]\s*(正常|需关注|异常)\s*[】\]][\s*]*[：:]?[\s*]*")
AI_LEVELS = {"正常": "normal", "需关注": "watch", "异常": "alert"}


def _split_analysis(text):
    """Split an answer into (markdown, level).

    The prompt asks for a leading level tag. The frontend renders the level as a
    badge, so the tag is cut from the text. An answer without a readable tag is
    shown as-is and rated 'watch'."""
    match = _AI_LEVEL.match(text or "")
    if not match:
        return text or "", "watch"
    return text[match.end():].lstrip(), AI_LEVELS[match.group(1)]


def _rate_ok(ip):
    """Sliding-window limiter. Returns (True, 0) or (False, retry_after_seconds)."""
    now = time.time()
    with _rl_lock:
        today = int(now // 86400)
        if _rl_day["day"] != today:
            _rl_day["day"] = today
            _rl_day["count"] = 0
        _rl_day["count"] += 1
        if _rl_day["count"] > RATE_GLOBAL_DAILY:
            return False, 3600
        hits = [t for t in _rl_hits.get(ip, []) if now - t < 3600]
        retry = 0
        if hits:
            since_last = now - hits[-1]
            if since_last < RATE_MIN_INTERVAL:
                retry = int(RATE_MIN_INTERVAL - since_last) + 1
            elif len(hits) >= RATE_PER_IP_HOUR:
                retry = int(3600 - (now - hits[0])) + 1
        if retry:
            _rl_hits[ip] = hits
            return False, max(retry, 1)
        hits.append(now)
        _rl_hits[ip] = hits
        if len(_rl_hits) > 256:  # prune stale IPs to keep memory bounded
            stale = [k for k, v in _rl_hits.items() if not v or now - v[-1] > 3600]
            for k in stale:
                _rl_hits.pop(k, None)
        return True, 0


def _snapshot_for_ai(ts=None):
    """Compact snapshot for the LLM: drop per-core and port-list detail."""
    if ts is None:
        with _lock:
            snap = dict(_cache)
    else:
        snap = _frame(ts)
    if not snap:
        return None
    return {
        "time": snap.get("time"),
        "uptime_seconds": snap.get("uptime_seconds"),
        "sysinfo": {k: snap.get("sysinfo", {}).get(k)
                    for k in ("hostname", "os", "kernel", "cpu_model", "cores")},
        "cpu": {"percent": snap.get("cpu", {}).get("percent"), "load": snap.get("load")},
        "memory": {"percent": snap.get("memory", {}).get("percent"),
                   "used": snap.get("memory", {}).get("used"),
                   "total": snap.get("memory", {}).get("total")},
        "swap": {"percent": snap.get("swap", {}).get("percent")},
        "disk": {"percent": snap.get("disk", {}).get("percent"),
                 "free": snap.get("disk", {}).get("free"),
                 "total": snap.get("disk", {}).get("total")},
        "network": {"recv_rate": snap.get("network", {}).get("recv_rate"),
                    "sent_rate": snap.get("network", {}).get("sent_rate")},
        "disk_io": {"read_rate": snap.get("disk_io", {}).get("read_rate"),
                    "write_rate": snap.get("disk_io", {}).get("write_rate")},
        "tcp_summary": {k: snap.get("tcp", {}).get(k)
                        for k in ("established", "listen", "time_wait", "close_wait", "total")},
        "top_processes": [
            {"name": p.get("name"), "user": p.get("user"),
             "mem_pct": p.get("mem"), "cpu_pct": p.get("cpu")}
            for p in (snap.get("processes") or [])[:5]
        ],
        "containers": [
            {"name": c.get("name"), "state": c.get("state"),
             "cpu_pct": c.get("cpu_percent"), "mem_pct": c.get("mem_percent")}
            for c in (snap["docker"] if isinstance(snap.get("docker"), list) else [])
        ],
        "systemd": snap.get("systemd"),
    }


def _trend_24h():
    """AVG/MAX of cpu & memory over the last 24h from SQLite, or None."""
    try:
        conn = _db_conn()
        try:
            row = conn.execute(
                "SELECT AVG(cpu), MAX(cpu), AVG(mem_pct), MAX(mem_pct), AVG(load1) "
                "FROM samples WHERE ts >= ?",
                (time.time() - 86400,),
            ).fetchone()
        finally:
            conn.close()
        if row and row[0] is not None:
            return {"cpu_avg": round(row[0], 1), "cpu_max": round(row[1], 1),
                    "mem_avg": round(row[2], 1), "mem_max": round(row[3], 1),
                    "load1_avg": round(row[4] or 0.0, 2)}
    except Exception:  # noqa: BLE001 - trend is optional for the analysis
        pass
    return None


def _call_llm(payload_text):
    body = {
        "model": AI_MODEL,
        # No temperature / max_tokens: the reasoning model picks its own budget.
        "reasoning_effort": AI_REASONING_EFFORT,
        "stream": False,
        "messages": [
            {"role": "system", "content": AI_SYSTEM_PROMPT},
            {"role": "user", "content": payload_text},
        ],
    }
    req = urllib.request.Request(
        AI_API_BASE.rstrip("/") + "/chat/completions",
        data=json.dumps(body).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "Authorization": "Bearer " + AI_API_KEY,
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=AI_TIMEOUT) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    msg = data["choices"][0]["message"]
    return (msg.get("content") or "").strip()


@app.get("/analyze")
def analyze(request: Request, ts: float = None):
    if not (AI_API_KEY and AI_API_BASE and AI_MODEL):
        return JSONResponse(status_code=503, content={"error": "AI 未配置，请检查 .env 里的 AI 设置"})
    ip = request.headers.get("X-Real-IP") or (request.client.host if request.client else "?")
    ok, retry_after = _rate_ok(ip)
    if not ok:
        return JSONResponse(
            status_code=429,
            content={"error": "请求过于频繁，请稍后再试", "retry_after": retry_after},
            headers={"Retry-After": str(retry_after)},
        )
    snapshot = _snapshot_for_ai(ts)
    if ts is not None and not snapshot:
        return JSONResponse(status_code=404, content={"error": "没有此时刻的快照"})
    if snapshot is None:
        return JSONResponse(status_code=503, content={"error": "指标预热中，请几秒后再试"})
    payload_text = (
        ("请仅解读此历史快照：\n" if ts is not None else "当前监控快照（JSON）：\n")
        + json.dumps({"snapshot": snapshot, "trend_24h": None if ts is not None else _trend_24h()},
                     ensure_ascii=False, separators=(",", ":"))
    )
    try:
        text = _call_llm(payload_text)
    except urllib.error.HTTPError as exc:
        print(f"AI model {AI_MODEL}: HTTP {exc.code}", flush=True)
        message = {
            404: "AI 模型或接口不可用，请检查上游配置",
            429: "AI 上游繁忙或额度不足，请稍后再试",
            401: "AI 上游认证失败，请检查服务端配置",
            403: "AI 上游拒绝访问，请检查模型权限",
        }.get(exc.code, "AI 上游调用失败，请稍后再试")
        return JSONResponse(status_code=502, content={"error": message})
    except TimeoutError:
        return JSONResponse(status_code=504, content={"error": "AI 解读超时，请稍后再试"})
    except Exception:  # noqa: BLE001 - never leak upstream/key details
        traceback.print_exc()
        return JSONResponse(status_code=502, content={"error": "AI 上游调用失败，请稍后再试"})
    if not text:
        return JSONResponse(status_code=502, content={"error": "AI 未返回解读内容，请稍后再试"})
    markdown, level = _split_analysis(text)
    return {"analysis": markdown, "level": level}


@app.get("/health")
def health():
    return {"status": "ok"}
