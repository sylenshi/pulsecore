# PulseCore

[English](README.md)

PulseCore（脉核）是一个轻量的 Linux 服务器监控看板：实时呈现 CPU、内存、磁盘、网络与 I/O，systemd 服务和 Docker 容器的状态，可回放的历史曲线，以及一位能解释这些数字的 AI 助手。

界面为中文。

![PulseCore 看板](docs/screenshot.jpg)

## 功能

- **实时脉搏** – 由真实指标驱动的粒子“脉搏”场景：逐核 CPU、负载、内存、Swap、磁盘用量与 I/O、网络速率、TCP 连接数；浏览器标签页图标反映当前健康状况。
- **主机详情** – 内存占用最高的进程、监听端口及其进程、Docker 容器的 CPU 与内存、systemd 服务。
- **历史回放** – 30 分钟、2 小时、6 小时三条时间线，分桶降采样并保留峰值和服务/容器状态变化，可拖回任意一次采样。
- **AI 快照解读** – “Pico”把一份快照写成简短的 Markdown 报告，并给出 正常 / 需关注 / 异常 的结论；支持任意 OpenAI 兼容接口，可选。
- **前端自包含** – 纯 HTML/JS，内置 Vue、TDesign、ECharts，无需构建、不依赖 CDN，可部署在任意子路径。
- **只读设计** – 接口只有 GET，没有写入端点和命令执行面，不采集进程命令行。

## 环境要求

- Linux（systemd），Docker 可选
- Python 3.10+
- 如需挂在子路径下，Nginx 或其他反向代理

## 快速开始

```bash
git clone https://github.com/sylenshi/PulseCore.git
cd PulseCore
python3 -m venv venv
. venv/bin/activate
pip install -r requirements.txt

cp backend/.env.example backend/.env   # 然后按需修改
uvicorn main:app --app-dir backend --host 127.0.0.1 --port 2028
```

此时接口已在 `http://127.0.0.1:2028/` 可用。页面部分把一个 location 指向 `frontend/`，再把 `api/` 反代到后端即可。Nginx 配置示例：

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

systemd 单元：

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

## 配置

配置来自环境变量或 `backend/.env`（参考 [`backend/.env.example`](backend/.env.example)），已设置的环境变量优先。

| 变量 | 默认值 | 作用 |
|---|---|---|
| `PULSECORE_SERVICES` | 空 | 要监控的 systemd 服务，逗号分隔 |
| `AI_API_BASE` | 空 | OpenAI 兼容接口地址，如 `https://api.example.com/v1` |
| `AI_MODEL` | 空 | 模型名 |
| `PULSECORE_AI_KEY` | 空 | API 密钥，不会下发到前端 |
| `AI_REASONING_EFFORT` | `medium` | 发给模型的思考强度 |
| `PULSECORE_AI_CONTEXT_FILE` | 空 | 给模型的服务器背景说明文件（参考 [`ai-context.example.txt`](backend/ai-context.example.txt)） |

历史数据保存在 `backend/data/pulsecore.db`：每分钟一个采样，保留 48 小时，回放最多 6 小时。

## 安全说明

PulseCore 没有登录。能打开页面的人就能看到主机名、内核版本、进程名、监听端口和容器名，也能触发 AI 解读（按 IP 和按天限流），消耗你的模型额度。如果这些信息不适合公开，请在反向代理层加认证或 IP 白名单。

## 接口

| 接口 | 返回 |
|---|---|
| `GET /metrics` | 当前快照（预热期间返回 503） |
| `GET /history?window=30m\|2h\|6h&after=<ts>&include_live=true` | 分桶后的曲线，含峰值和事件 |
| `GET /frame?ts=<ts>` | 该时刻保存的完整快照 |
| `GET /analyze[?ts=<ts>]` | `{analysis: markdown, level: normal\|watch\|alert}` |
| `GET /health` | `{status: ok}` |

## 开发

```bash
python -m unittest backend.test_replay          # 后端单元测试
node test-pulse.cjs                             # 浏览器回归测试（需要 playwright-core）
```

## 许可证

[MIT](LICENSE)。前端内置的库保留各自许可证：Vue、TDesign（MIT），ECharts（Apache-2.0）。
