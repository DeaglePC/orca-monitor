<div align="center">

<img src="./assets/banner.svg" alt="Orca Monitor" width="100%" />

# Orca Monitor

**Real-time per-bot & per-project token observability, live generation speed (`tok/s`), and multi-machine CPU, memory, network, and disk monitoring — natively built for [Orca](https://onorca.dev).**

<p>
  <a href="./README.md"><strong>English</strong></a> ·
  <a href="./README.zh-CN.md">简体中文</a>
</p>

<p>
  <img src="https://img.shields.io/badge/Orca_Plugin-v1.4.291+-38bdf8?style=for-the-badge" alt="Orca Plugin" />
  <img src="https://img.shields.io/badge/TypeScript-Strict-3178c6?style=for-the-badge&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Dependencies-Zero-10b981?style=for-the-badge" alt="Zero Dependencies" />
  <img src="https://img.shields.io/badge/i18n-8_Languages-8b5cf6?style=for-the-badge" alt="8 Languages" />
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-f59e0b?style=for-the-badge" alt="MIT License" /></a>
</p>

<p>
  <a href="#-screenshots">Screenshots</a> ·
  <a href="#-features">Features</a> ·
  <a href="#-architecture">Architecture</a> ·
  <a href="#-installation">Installation</a> ·
  <a href="#-multi-machine-monitoring">Multi-Machine</a> ·
  <a href="#-languages">Languages</a> ·
  <a href="#-settings--commands">Settings</a> ·
  <a href="#-privacy--permissions">Privacy</a>
</p>

</div>

---

## 📸 Screenshots

<p align="center">
  <img src="./assets/cover.jpg" alt="Orca Monitor — Token Analytics & Multi-Machine Telemetry Overview" width="100%" />
</p>

<table>
  <tr>
    <td align="center" width="50%">
      <img src="./assets/screenshots/01-dashboard-dark-en.jpg" alt="Token Dashboard (Dark Theme, English)" width="100%" /><br/>
      <sub><strong>Token Dashboard (Dark · EN)</strong> — Hero strip, smooth monotone curves, active streams, proportional distribution bar &amp; bot leaderboard</sub>
    </td>
    <td align="center" width="50%">
      <img src="./assets/screenshots/02-machines-dark-en.jpg" alt="Multi-Machine System Monitor" width="100%" /><br/>
      <sub><strong>Multi-Machine Monitor</strong> — Real-time CPU, Memory, Network, Disk &amp; Orca App RAM across macOS, Linux SSH &amp; Windows LAN peers</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="./assets/screenshots/03-dashboard-bento-zh.jpg" alt="Bento Avatar Grid & Chinese Locale" width="100%" /><br/>
      <sub><strong>Bento Avatar Grid (中文 · Auto Locale)</strong> — Clean card grid for large bot fleets, automatically matching Orca's UI language</sub>
    </td>
    <td align="center" width="50%">
      <img src="./assets/screenshots/04-dashboard-light-en.jpg" alt="Token Dashboard (Light Theme)" width="100%" /><br/>
      <sub><strong>Light Theme Sync</strong> — Automatically mirrors Orca's light and dark color scheme</sub>
    </td>
  </tr>
</table>

---

## ✨ Features

| Capability | What You Get |
| --- | --- |
| **📊 Per-Bot & Per-Project Token Analytics** | Unified multi-source ingestion across Orca native sessions (`agent-session-domain.db`), Codex (`orca-codex-usage.json` + `~/.codex/sessions`), Claude Code (`~/.claude/projects`), and Orca Host API — with strict deduplication so streamed messages are never double-counted. |
| **🧩 Token Share Breakdown (Tools · Reasoning · LLM)** | Visualizes where tokens actually go with a 3-mode **Token Share** card: **By Source** (`Tool Calls`, `Reasoning`, `LLM Output`, `User Prompt`, `System & Skills` proportionally attributed from session payloads), **Billing** (exact `Cache Read` / `Fresh Input` / `Output` / `Cache Write`), and **Top Tools** (per-tool call counts & token share such as `write_file`, `execute`, `edit_file`, `shell`, `read_file`) — plus per-bot and per-project breakdown strips inside expandable detail drawers. |
| **⚡ Live Generation Speed (`tok/s`)** | Sliding-window live output generation speed (`outputTokens / sec`) across all active streams (strictly excluding cached prompt/input bursts), active stream ribbon with avatars/logos, 2-minute live dual-curve waveform, average & peak throughput, and real-time Orca status bar badge. |
| **📈 Smooth Monotone Charts & Heatmap** | Fritsch–Carlson monotone cubic Bezier spline area charts (with one-click Curve / Bar toggle), interactive glass hover tooltips, expandable input / output / cache-write / cache-read breakdown drawer, and 53-week GitHub-style activity heatmap. |
| **🎨 Real Bot Avatars & Brand Logos** | Automatically loads your Orca bot avatars (`~/.orca/bots/*/avatar.*`) and renders crisp inline vector brand logos for **Antigravity**, **Codex (OpenAI)**, **Claude**, **Gemini**, and **OpenCode**. |
| **🗂 Clean Table & Bento Grid Layouts** | Designed for large bot fleets (18+ bots): single-surface hairline table with a Top-5 proportional stacked bar, Top-8 pagination, instant search/sort, expandable detail drawers, and a one-click **Bento Avatar Grid** view. |
| **🖥 Multi-Machine Resource & Remote Token Monitor** | Live **CPU, Memory, Network (↓/↑), and Disk (usage + I/O + IOPS)** across your local machine (macOS / Linux / Windows), Orca SSH & WSL targets (`orca host list`), saved remote Orca environments (`orca environment list`), paired Orca devices (`orca-devices.json`), and custom SSH / LAN HTTP telemetry peers — **plus switch your Token Dashboard to any connected LAN machine** (e.g., inspect your Mac Mini's bots, real avatars, live `tok/s`, and trends straight from Windows!). |
| **🌍 Auto-Follows Orca Language (8 Locales)** | Automatically tracks `window.orca.locale` live with zero configuration across **English, 简体中文, 繁體中文, 日本語, 한국어, Deutsch, Français, and Español**. |
| **🖼 Sidebar + Full-Width Wide Dashboard** | Responsive right-sidebar panel plus a one-click **Wide** button (`Orca Monitor: Open Wide Dashboard`) that opens a full-width dashboard tab inside Orca over a session-token-authenticated loopback server (`127.0.0.1`). |
| **📦 Zero Dependencies & CSV Export** | Pure TypeScript + vanilla HTML/CSS/SVG with zero runtime npm packages and zero build step. Export bot, project, or model breakdowns to CSV in one click. |

---

## 🏗 Architecture

```mermaid
flowchart LR
    subgraph Sources["Local & Remote Telemetry Sources"]
        DB["Orca SQLite DBs<br/>(profile-state &amp; sessions, read-only)"]
        LOGS["Codex &amp; Claude<br/>JSONL Logs"]
        LOCAL["Local OS Probes<br/>(macOS / Linux / Win)"]
        REMOTE["SSH · WSL · Orca Envs<br/>&amp; LAN Telemetry Peers"]
    end

    subgraph Worker["Orca Trusted Worker (src/worker.ts)"]
        TC["TokenCollector<br/>(Deduplicated + Live tok/s)"]
        MC["MachineCollector<br/>(CPU · RAM · Net · Disk)"]
        AV["BotAvatarLoader<br/>(Cached Thumbnails)"]
        WS["WideDashboardServer<br/>(127.0.0.1 Loopback + SSE)"]
    end

    subgraph UI["Orca Surfaces"]
        PANEL["Right Sidebar Panel<br/>(src/panel.html)"]
        WIDE["Wide Dashboard Tab<br/>(Full-Width View)"]
        BAR["Status Bar Item<br/>(Live tok/s · CPU · RAM)"]
    end

    DB --> TC
    LOGS --> TC
    LOCAL --> MC
    REMOTE --> MC
    TC --> PANEL
    MC --> PANEL
    AV --> PANEL
    TC --> WS
    MC --> WS
    AV --> WS
    WS --> WIDE
    TC --> BAR
    MC --> BAR
```

---

## 🚀 Installation

### Option 1: Install from GitHub (Recommended)

Requires **Orca v1.4.291+** with plugins enabled (*Settings → Plugins → Turn on plugins*):

```bash
# 1. Inspect the plugin's requested permissions and get the approval fingerprint
orca plugin install DeaglePC/orca-monitor --json

# 2. Review the printed capabilities, then re-run with the returned --approve fingerprint
orca plugin install DeaglePC/orca-monitor --approve <fingerprint> --json
```

To update to the latest tagged release later:

```bash
orca plugin update DeaglePC.pulse-monitor --json
```

### Option 2: Install from Local Clone

```bash
git clone https://github.com/DeaglePC/orca-monitor.git
cd orca-monitor

orca plugin validate . --json
orca plugin inspect . --json
orca plugin install . --approve <fingerprint> --json
```

Once installed, open the **Orca Monitor** panel from Orca's right sidebar (or run `orca plugin open DeaglePC.pulse-monitor --panel monitor-dashboard`), or click the live metric in the status bar to launch the full-width Wide Dashboard tab.

---

## 🖥 Multi-Machine Monitoring

Orca Monitor automatically discovers machines connected to your Orca setup:

1. **Local Machine** — zero setup on macOS (`vm_stat`, `netstat`, `df`, `iostat`, `ps`), Linux (`/proc/stat`, `/proc/meminfo`, `/proc/net/dev`, `/proc/diskstats`, `df`), and Windows, including **Orca App & per-worktree RAM diagnostics** (`orca diagnostics memory`).
2. **SSH & WSL Hosts** — automatically discovered from `orca host list` and probed non-interactively (`BatchMode=yes`).
3. **Remote Orca Environments** — discovered from `orca environment list`.
4. **Paired Orca Devices & Cross-Platform LAN Peers (Hardware + Token Dashboard)** — paired devices from `orca-devices.json` appear automatically. Click **Bind Probe** (or **+ Add Remote LAN Machine…** in the Token Dashboard machine switcher) to connect:
   - **SSH Mode** (Linux / macOS): enter an SSH config alias or `user@host` for CPU / RAM / Network / Disk.
   - **LAN Telemetry & Token HTTP Mode** (Windows ↔ macOS ↔ Linux):
     1. On the remote host (e.g. **Mac Mini**), enable **Expose LAN Telemetry & Token Endpoint** in *Settings → Plugins → Orca Monitor*.
     2. Open the **Machines** tab on the host and click **Copy URL** & **Copy Token** in the LAN banner.
     3. On your viewer machine (e.g. **Windows**), paste the URL & Bearer Token in **Add Machine** (`LAN Telemetry HTTP`) and click **Save & Probe**.
     4. Switch to that machine from the **Token Dashboard machine selector** (or click **View Tokens** on its machine card) to browse its bots, real avatars, projects, models, trends, heatmap, and live `tok/s` in real time — and export its CSV!

---

## 🌍 Languages

Orca Monitor **follows Orca's UI language automatically** (`window.orca.locale`) and updates immediately if you change Orca's language — including when launching the Wide Dashboard tab.

| Locale | Language |
| --- | --- |
| `en` | English |
| `zh-CN` | 简体中文 (Simplified Chinese) |
| `zh-TW` | 繁體中文 (Traditional Chinese) |
| `ja` | 日本語 (Japanese) |
| `ko` | 한국어 (Korean) |
| `de` | Deutsch (German) |
| `fr` | Français (French) |
| `es` | Español (Spanish) |

You can also override the language manually anytime in **Settings → Plugins → Orca Monitor → Language**.

---

## ⚙ Settings & Commands

### Settings

| Key | Default | Description |
| --- | --- | --- |
| `language` | `auto` | Dashboard UI language (`auto` follows Orca's UI locale, or pick any of the 8 supported languages). |
| `refreshIntervalSec` | `2` | Live polling interval in seconds (`1–30`) for token speed and local machine metrics. |
| `currency` | `USD` | Currency for estimated token costs (`USD` `$` or `CNY` `¥`). |
| `remoteProbeEnabled` | `true` | Automatically probe SSH, WSL, remote Orca environments, and configured HTTP telemetry peers. |
| `remoteProbeTimeoutSec` | `4` | Per-machine timeout (`2–15` seconds) for remote telemetry probes. |
| `orcaCliPath` | `""` | Optional custom path to the `orca` CLI executable (leave empty for auto-detection). |
| `enablePeerTelemetryServer` | `false` | Opt-in HTTP server exposing this machine's telemetry on your LAN, protected by a random Bearer Token. |
| `peerTelemetryPort` | `19680` | TCP port used when `enablePeerTelemetryServer` is enabled. |

### Commands

| Command ID | Title | Description |
| --- | --- | --- |
| `pulse-monitor.openWide` | **Orca Monitor: Open Wide Dashboard** | Launches the full-width dashboard in an Orca tab (also triggered by clicking the status bar item). |
| `pulse-monitor.refresh` | **Orca Monitor: Refresh Telemetry Now** | Forces an immediate refresh of all token logs, SQLite caches, and machine probes. |

---

## 🔒 Privacy & Permissions

Orca Monitor is **100% local-first** and sends zero telemetry to any external server:

- **Read-only data access**: Orca SQLite databases are opened strictly in `{ readOnly: true }` mode; Codex/Claude JSONL files are read incrementally from disk.
- **Zero external network inside panels**: All SVG brand logos, charts, CSS, and bot avatars are rendered locally inside Orca's sandboxed frame.
- **Authenticated loopback Wide Server**: Binds strictly to `127.0.0.1` on an ephemeral port and requires a random per-session token on every HTML, API, and SSE request.
- **Opt-in LAN Telemetry & Token Endpoint**: Disabled by default (`enablePeerTelemetryServer: false`); when explicitly enabled, every `/telemetry`, `/tokens`, `/tokens/tick`, and `/avatars` request requires a 128-bit Bearer Token.

### Requested Capabilities

| Capability | Purpose |
| --- | --- |
| `workspace:read` | Map token sessions and memory diagnostics to Orca projects and worktrees. |
| `workspace:write` | Support the **Open in Orca** button inside bot/project detail drawers. |
| `agent:read` | Receive live `agent.status.changed` events for instant active-stream updates. |
| `history:read` | Read local agent session metadata and token counts from Orca Host API. |
| `storage:own` | Persist user-configured remote machine probes and the generated LAN peer token. |
| `settings:own` | Read plugin settings (language, polling interval, currency, remote probe options). |
| `notifications:show` | Surface command feedback notifications when requested. |

---

## 🛠 Development & Testing

```bash
# Validate manifest, capabilities, and static rules
orca plugin validate . --json

# Run full unit test suite (collectors, pricing, worker RPCs, and 8-locale i18n checks)
orca plugin test . --json

# Inspect manifest summary, file size, and content hash
orca plugin inspect . --json

# Live-reload development workflow
orca plugin dev watch .
```

---

## 📄 License

[MIT](./LICENSE) © 2026 [DeaglePC](https://github.com/DeaglePC)
