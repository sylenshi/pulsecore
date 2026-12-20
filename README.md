# PulseCore

[中文说明](README.zh-CN.md)

PulseCore (脉核) is a lightweight dashboard that watches a Linux server's
heartbeat: live CPU, memory, disk, network and I/O, the state of systemd
services and Docker containers, a replayable history, and an AI companion
that explains what the numbers mean.

The UI is in Chinese.

![PulseCore dashboard](docs/screenshot.jpg)

## Features

- **Live pulse** – a particle "pulse" scene driven by real metrics, with
  per-core CPU, load, memory, swap, disk usage and I/O, network rates and TCP
  connection counts. A tab icon reflects the current health.
- **Host details** – top processes by memory, listening ports with their
  owning process, Docker containers with CPU and memory, systemd units.
- **Replay** – 30-minute, 2-hour and 6-hour timelines with bucketed series,
  preserved peaks and service/container state changes; scrub back to any
  stored frame.
- **AI snapshot analysis** – "Pico" turns a snapshot into a short Markdown
  report with a 正常 / 需关注 / 异常 verdict, through any OpenAI-compatible
  endpoint. Optional.
- **Self-contained frontend** – plain HTML/JS with Vue, TDesign and ECharts
  bundled; no build step, no CDN, works under any sub-path.
- **Read-only by design** – GET-only API, no write endpoints, no command
  execution surface, process command lines are never collected.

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
