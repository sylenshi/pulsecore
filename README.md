<p align="center">
  <img src="frontend/apple-touch-icon.png" width="128" alt="PulseCore">
</p>

<h1 align="center">PulseCore</h1>

<p align="center"><strong>Feel every heartbeat of your server.</strong></p>

<p align="center">
  <a href="https://github.com/sylenshi/pulsecore/releases/tag/v1.0.0"><img src="https://img.shields.io/badge/version-1.0.0-2f7a4d" alt="version 1.0.0"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-2f7a4d" alt="license MIT"></a>
  <img src="https://img.shields.io/badge/Python-3.10%2B-3776AB?logo=python&logoColor=white" alt="Python 3.10+">
  <img src="https://img.shields.io/badge/FastAPI-009688?logo=fastapi&logoColor=white" alt="FastAPI">
  <img src="https://img.shields.io/badge/Vue-3-42b883?logo=vuedotjs&logoColor=white" alt="Vue 3">
</p>

<p align="center"><strong>v1.0.0</strong> · Released on 2026-12-20</p>

<p align="center"><strong>English</strong> · <a href="README.zh-CN.md">简体中文</a></p>

A server is alive: it has a pulse, and that pulse tells you how it is doing. **PulseCore** (脉核, "pulse core") turns a Linux machine's vitals into a single living heartbeat. The page itself is an electrocardiogram whose line beats with real load, the browser tab's icon pulses with the machine's health, every beat of the last hours can be replayed, and a small companion named **Pico** reads any snapshot and tells you in plain words whether things are fine. Everything is read-only, self-contained and light enough to sit on the small server it watches.

The UI is in Chinese.

## Features

- **A living pulse, not a wall of charts** — the home screen is one particle heartbeat driven by real metrics: per-core CPU (`/metrics`), load, memory, swap, disk usage and I/O, network rates and TCP connection counts. The scenes cycle on their own; click the pulse to pause the cycle, or pick CPU + memory, disk, network or services directly.
- **A heartbeat in the browser tab** — the favicon is the ECG mark itself, and its peaks animate with current health, so an open tab tells you at a glance whether the machine is calm or struggling.
- **What's under the hood, one click away** — top processes by memory, listening ports with their owning process, Docker containers with CPU and memory, and the systemd units you care about.
- **Memory of every beat** — 30-minute, 2-hour and 6-hour timelines (`/history`) keep bucketed series, preserved peaks and service/container state changes; scrub back to any stored frame (`/frame`).
- **Pico, the snapshot reader** — ask about the current moment or any past frame and the companion turns it into a short Markdown report with a 正常 / 需关注 / 异常 verdict (`/analyze`), through any OpenAI-compatible endpoint. Optional.
- **Self-contained frontend** — plain HTML/JS with Vue, TDesign and ECharts bundled; no build step, no CDN, works under any sub-path.
- **Read-only by design** — GET-only API, no write endpoints, no command execution surface, process command lines are never collected.

![PulseCore dashboard](docs/screenshot.jpg)

## Requirements

- Linux with systemd (Docker is optional)
- Python 3.10+
- Nginx or another reverse proxy if you want to serve it under a sub-path

## Quick start

```bash
git clone https://github.com/sylenshi/PulseCore.git
cd PulseCore
python3 -m venv venv
. venv/bin/activate
pip install -r requirements.txt

cp backend/.env.example backend/.env   # then edit it
uvicorn main:app --app-dir backend --host 127.0.0.1 --port 2028
```

The API now answers on `http://127.0.0.1:2028/`. To serve the page, point a
location at `frontend/` and proxy `api/` to the backend. Nginx snippet:

```nginx
location /PulseCore/ {
    alias /opt/PulseCore/frontend/;
    index index.html;
    try_files $uri $uri/ /PulseCore/index.html;
}
location /PulseCore/api/ {
    proxy_pass http://127.0.0.1:2028/;
}
```

Systemd unit:

```ini
[Unit]
Description=PulseCore API
After=network.target

[Service]
User=www-data
WorkingDirectory=/opt/PulseCore/backend
ExecStart=/opt/PulseCore/venv/bin/python -m uvicorn main:app --host 127.0.0.1 --port 2028
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
```

## Configuration

Settings come from environment variables or `backend/.env` (see
[`backend/.env.example`](backend/.env.example)); real environment variables
win.

| Variable | Default | Purpose |
|---|---|---|
| `PULSECORE_SERVICES` | empty | systemd units to watch, comma-separated |
| `AI_API_BASE` | empty | OpenAI-compatible base URL, e.g. `https://api.example.com/v1` |
| `AI_MODEL` | empty | model name |
| `PULSECORE_AI_KEY` | empty | API key; never reaches the frontend |
| `AI_REASONING_EFFORT` | `medium` | reasoning effort sent to the model |
| `PULSECORE_AI_CONTEXT_FILE` | empty | text file describing your server for the model (see [`ai-context.example.txt`](backend/ai-context.example.txt)) |

History is stored in `backend/data/pulsecore.db`: one sample per minute, kept
for 48 hours, replay covers up to 6 hours.

## Security notes

PulseCore has no login. Whatever can reach the page can see the hostname,
kernel, process names, listening ports and container names, and can trigger
AI analyses (rate-limited per IP and per day) that spend your model quota.
Put it behind authentication or an IP allow-list in your reverse proxy if the
host details are not meant to be public.

## API

| Endpoint | Returns |
|---|---|
| `GET /metrics` | current snapshot (503 while warming up) |
| `GET /history?window=30m\|2h\|6h&after=<ts>&include_live=true` | bucketed series with peaks and events |
| `GET /frame?ts=<ts>` | the full snapshot stored at that time |
| `GET /analyze[?ts=<ts>]` | `{analysis: markdown, level: normal\|watch\|alert}` |
| `GET /health` | `{status: ok}` |

## Development

```bash
python -m unittest backend.test_replay          # backend unit tests
node test-pulse.cjs                             # browser regression (needs playwright-core)
```

## License

[MIT](LICENSE). Bundled frontend libraries keep their own licenses: Vue and
TDesign (MIT), ECharts (Apache-2.0).
