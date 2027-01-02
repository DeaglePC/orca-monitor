<div align="center">

<img src="./assets/banner.svg" alt="Pulse Monitor for Orca" width="100%" />

# Pulse Monitor for Orca

**See which Bots need you, which automations failed and which sessions drove spending. Open Pulse Monitor in [Orca](https://orca.dev) or follow local activity from the sidebar.**

<p>
  <a href="./README.md"><strong>English</strong></a> ·
  <a href="./README.zh-CN.md">简体中文</a>
</p>

<p>
  <img src="https://img.shields.io/badge/Orca_Plugin-v1.4.330+-38bdf8?style=for-the-badge" alt="Orca Plugin" />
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

All screenshots use sample data. Select a screenshot to enlarge it or build the interactive offline preview below.

<table>
  <tr><th width="50%">Bot status and live throughput</th><th width="50%">Run history and attributed cost</th></tr>
  <tr><td valign="top"><a href="./assets/screenshots/bots-light-zh-CN.jpg"><img src="./assets/screenshots/bots-light-zh-CN.jpg" width="100%" alt="Bot status and live throughput" /></a></td><td valign="top"><a href="./assets/screenshots/automations-dark-en.jpg"><img src="./assets/screenshots/automations-dark-en.jpg" width="100%" alt="Run history and attributed cost" /></a></td></tr>
  <tr><th width="50%">Daily session and task breakdown</th><th width="50%">Machine health and sample history</th></tr>
  <tr><td valign="top"><a href="./assets/screenshots/sessions-light-zh-CN.jpg"><img src="./assets/screenshots/sessions-light-zh-CN.jpg" width="100%" alt="Daily session and task breakdown" /></a></td><td valign="top"><a href="./assets/screenshots/machines-dark-en.jpg"><img src="./assets/screenshots/machines-dark-en.jpg" width="100%" alt="Machine health and sample history" /></a></td></tr>
  <tr><th width="50%">Trends and token breakdown</th><th width="50%">Cost changes by Bot</th></tr>
  <tr><td valign="top"><a href="./assets/screenshots/dashboard-dark-en.jpg"><img src="./assets/screenshots/dashboard-dark-en.jpg" width="100%" alt="Trends and token breakdown" /></a></td><td valign="top"><a href="./assets/screenshots/dashboard-light-en.jpg"><img src="./assets/screenshots/dashboard-light-en.jpg" width="100%" alt="Cost changes by Bot" /></a></td></tr>
</table>

[View the 1.7.1 gallery](https://github.com/DeaglePC/orca-monitor/blob/v1.7.1/README.md#-screenshots)

---

## ✨ Features

### Find the Bot that needs you

1. Open **Monitor** in Orca’s left navigation and select **Bot monitor**. Choose **This Machine** and **All Agents** for complete local status. When the status bar shows waiting Bots, select it to go to the longest wait.
2. Filter by **Needs attention** for input or permission requests, a latest turn that failed in the last 24 hours, or a task whose latest run failed in the selected period. Search by Bot, model or task, pin a Bot, or use **Open in Orca** for its local workspace.
3. Select a Bot to see open conversations, live speed, usage, cache metrics and linked tasks. Select a task to see its schedule, the latest six runs and completion rate in **Automations**.
4. **Latest usage sessions** opens the most recent day with attributed usage, filtered to the Bot or task. The full page remembers its filters and scroll position independently of the sidebar.

Hover over the throughput chart or focus it and use the left and right arrow keys to inspect up to 24 samples in order. **Time waiting** starts at the time reported by Orca, or at the first observed wait if Orca provides no start time. When one pane finishes, pending prompts in other panes stay visible.

Status combines Orca events, workspaces, active chats and live output. Pulse flags missing run history. With a single agent or remote source selected, the page shows the available usage and marks uncertain states as unknown.

### Trace a spike to a session

1. In **Usage**, select the machine, agent and period. Expand **Cost changes** to compare Bots, projects or models. Bars to the left of center show savings. Bars to the right show increases. Model costs overlap the Bot and project totals, so avoid adding those views together.
2. Choose **Total Tokens**, **Est. Cost** or **Cache Hit Rate** and hover for details. Select **Peak** to open sessions on the busiest day for that metric. Select any trend point, bar or heatmap day to see its breakdown and rankings. The top metrics retain the original range.
3. In **Sessions**, switch days on the seven-day chart and compare cost or tokens. Select a row to inspect its share of the day, tasks, tools and session ID. **Open in Orca** focuses a matching live local terminal when possible, otherwise it opens the associated workspace.
4. Use **Clear date** or `Esc` to return. Keyboard users can navigate charts with the arrow keys and confirm with Enter.

### Track scheduled Bot usage

**Last run failed** matches the red navigation count. It counts tasks whose most recent run in the selected period failed. **Failed in period** also includes tasks that later succeeded. Select a marker in **Recent runs** or use the left and right arrow keys to inspect the time, trigger and outcome.

**Automations** separates execution records from billed usage. Completion rate is completed runs divided by completed plus failed runs. Skipped, cancelled, running, pending and unknown runs are excluded. A task can have a result without any attributed usage. Pulse distinguishes namesakes by Bot and task ID.

Search **Bots** by task name and expand a Bot to see runs, tokens and estimated cost for each automation. Scheduled and manually triggered runs appear separately. Select a day and expand **Sessions** for that day's breakdown. Remote task details require support on both machines.

Pulse uses each turn's run metadata. Multiple requests from one run count once. Regular chats and usage without a reliable task match stay in the total and appear under **Other usage** alongside matched tasks. Bot and session CSVs keep one row per entry and append scheduled tokens, all automation tokens and a JSON breakdown. Review task names before sharing a CSV.

### Reading the numbers

| Metric | How it works |
| --- | --- |
| Usage | Pulse combines read-only Orca databases and Host API data with Codex and Claude Code logs. A provider charge supersedes a journal estimate when the provider, session or thread, and turn or message ID match. Missing IDs can limit deduplication. Session-only totals belong to the last active day. |
| Comparisons | Today compares with yesterday up to the same local time. Other finite ranges compare with the preceding interval of equal length. All-time and zero baselines omit the change. Speed compares averages and cache hit rate uses percentage points. |
| Live speed | Output tokens per second. The solid line shows current throughput and the dashed line averages the last five samples. Orca’s status bar always reports the local machine. |
| Calendar | The heatmap covers 53 weeks independently of the overview range. Scroll horizontally on small screens. Dates use the source machine’s time zone, falling back to the viewer’s zone for older peers. Hatching marks days before known coverage. |
| Attribution | Source shares are estimates based on session payloads. Billing groups input, output and cache reads and writes. Tool percentages use tool tokens as the denominator. Session rows show tools used across the session and the highest-usage model for the selected day. |
| Cost | Estimates use the [built-in rate card](./src/pricing.ts) with a fallback for unknown models. Cache savings compare the price of reading cached tokens with equivalent fresh input, excluding writes. CNY display uses a fixed 7.2 CNY per USD. Check your provider’s invoice for actual charges. |

### Sidebar and export

The sidebar summarizes today’s local usage, Bots that need you, recent failures, budgets and machine issues. Select an item to open it on the full page. **Details** keeps the independent sidebar filters, chart controls, sorting and layouts.

CSV exports include every row matching the current filters and search, including collapsed rows. Session CSVs retain the Bot or task selection. A shared session appears once in the full list. Opening it from a Bot includes only that Bot's usage in the session. Costs use USD and execution times use UTC. Machines exports device health and resource readings. Review names and session IDs before sharing.

---

## 🏗 Architecture

The native page (`monitor-page`) and sidebar (`monitor-dashboard`) share a worker. Both request snapshots and live samples through the Orca panel API and store separate view preferences. Neither requires a local web server. The separate dashboard tab and LAN sharing each start on demand.

During the first history scan, Bot status and machine readings appear as they become available. Usage exports wait for complete totals. Later scans reuse statistics for unchanged sessions and read appended log records. Manual refresh checks usage sources again. If the database is temporarily unreadable, an open panel keeps its last successful totals and marks them stale. Large replies are split into parts from one snapshot and sent only to the panel that requested them.

---

## 🚀 Installation

**2.0 requires Orca 1.4.330 or later** with plugins enabled in **Settings → Plugins**. Older hosts can keep using [1.7.1](https://github.com/DeaglePC/orca-monitor/tree/v1.7.1). Check the installed plugin key with `orca plugin list`.

### Use the local 2.0 build

From the extracted directory or this checkout, run the read-only checks first.

```bash
orca plugin validate . --json
orca plugin inspect . --json
```

- For a local install from this same directory, run `orca plugin update local.pulse-monitor --json`. Check the source path because updates read the original directory.
- For a fresh install, run `orca plugin install . --json`. Review the capabilities. If you trust the plugin, use the returned fingerprint with `orca plugin install . --approve <fingerprint> --json`.

Open **Monitor** from the left navigation or **Pulse Monitor for Orca** from the right sidebar. Alternatively run `orca plugin open local.pulse-monitor --panel monitor-page`. If navigation from a command fails, use the icon and check `orcaCliPath` in settings.

### Install a published release from GitHub

GitHub installs use published versions. Use the local directory above for unreleased changes.

```bash
# 1. Inspect the plugin's requested permissions and get the approval fingerprint
orca plugin install DeaglePC/orca-monitor --json

# 2. Review the printed capabilities, then re-run with the returned --approve fingerprint
orca plugin install DeaglePC/orca-monitor --approve <fingerprint> --json
```

Use the following command to update to the latest compatible release.

```bash
orca plugin update deaglepc.pulse-monitor --json
```

---

## 🖥 Multi-Machine Monitoring

The full page opens in split view with issues first. Select an online machine and drag the sample history control, click a graph or use the arrow keys to inspect CPU, memory, network and disk I/O together. The collector retains up to 60 samples. Use the reset button to return to the latest sample. Cards and compact list layouts are also available.

**Issues first** prioritizes devices that need attention. Process-only readings are labeled separately and excluded from whole-host resource totals. Test SSH or LAN before saving. If a peer disconnects, the dashboard keeps the loaded history and clears its live speed.

Choose **Hide** on an automatically discovered machine with no saved probe to stop probing it and exclude it from this viewer's list and totals. The choice survives refreshes and restarts. Orca pairings and host settings stay intact. To resume monitoring, expand **Hidden machines** above the list and choose **Restore** for that machine.

**As of v1.6.3, remote discovery and probes are off by default.** To monitor other machines, open *Settings → Plugins → Pulse Monitor for Orca* on the viewer and enable **Probe Remote Machines**. This lets Pulse Monitor periodically query the hosts and environments configured in Orca and any saved HTTP peers. Local monitoring works with this setting off. Sharing this machine on the LAN has a separate switch.

1. **Local Machine** — no setup required on macOS, Linux or Windows. The plugin uses `orca diagnostics memory` for Orca and worktree memory usage.
2. **SSH & WSL Hosts** — discovered through `orca host list` after opt-in. SSH runs non-interactively with `BatchMode=yes` and `StrictHostKeyChecking=yes`. Verify the host key independently before the first probe. Unknown or changed keys block the connection. WSL probes use the configured distribution name.
3. **Remote Orca Environments** — Pulse Monitor combines servers from `orca host list` and `orca environment list` by environment ID. The paired count includes these servers and incoming desktop clients. Orca provides process diagnostics. Bind SSH or LAN telemetry for whole-machine metrics.
4. **Paired Orca Devices & Cross-Platform LAN Peers (Hardware + Token Dashboard)** — paired devices from `orca-devices.json` appear automatically. Click **Bind Probe** (or **+ Add Remote LAN Machine…** in the Token Dashboard machine switcher) to connect:
   - **SSH Mode** (Linux / macOS): enter an SSH config alias or `user@host` for CPU / RAM / Network / Disk.
   - **LAN Telemetry & Token HTTP Mode** (Windows ↔ macOS ↔ Linux):
     1. On the remote host (e.g. **Mac Mini**), enable **Expose LAN Telemetry & Token Endpoint** in *Settings → Plugins → Pulse Monitor for Orca*.
     2. With a pairing-capable build on both devices, choose **Allow pairing** in **Machines** on the Mac. Within two minutes, choose **Connect via LAN** on the Mac card in Windows or use **Find on LAN**. Select the Mac and click **Pair**.
     3. Compare the codes on both screens. If they match, click **Allow** on the Mac. Windows saves the connection and reconnects at the same address after a restart. To remove a viewer, choose **Revoke** under **Authorized viewers** on the Mac.
     4. Switch to that machine from the **Token Dashboard machine selector** (or click **View Tokens** on its machine card) to browse its bots, real avatars, projects, models, trends, heatmap, and live `tok/s` in real time — and export its CSV!

Discovery uses multicast on private IPv4 networks (UDP port 19681) and direct addresses already saved by Orca. If multicast is blocked, enter the sharing computer's address under **Add Machine → LAN Telemetry HTTP** and click **Pair**. For older builds, use **Copy URL** and **Copy Token** to connect manually.

### System metrics and tokens over an SSH tunnel

A paired card with no samples means Pulse found an Orca pairing record. Forwarding only the Orca port provides at most Orca process diagnostics. For system metrics alone, choose **Bind Probe → SSH** and enter an SSH alias or `user@host` that works non-interactively.

1. On the remote machine, turn on **SSH Tunnel Only (127.0.0.1)** before enabling **Expose LAN Telemetry & Token Endpoint**. Pulse listens only on loopback and skips LAN discovery announcements.
2. Keep the existing Orca tunnel open. In a second terminal on the viewer, replace `user@host` with the SSH login for the computer running Pulse. If you changed the remote port, replace `19680`. Leave this command running.

   ```sh
   ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:29680:127.0.0.1:19680 user@host
   ```

3. Choose **Allow pairing** on the remote machine. Within two minutes, choose **SSH tunnel** on the existing card, enter local port `29680` and click **Pair**. Compare both codes and click **Allow** on the remote machine if they match. Reuse the same local port when reconnecting.

With a v1.7.1 viewer, choose **Bind Probe → LAN Telemetry HTTP** on the original card and save `http://127.0.0.1:29680` with the sharing machine's token. Older hosts listen on the LAN, so only enable sharing on a trusted network.

**Windows connects to a Mac but the Mac is missing from Machines?** Run `orca environment list` on Windows. If the Mac is listed, check **Probe Remote Machines**, set **Custom Orca CLI Path** to `resources\bin\orca.exe` inside the Orca installation folder, then click **Probe Now**. The top-level `Orca.exe` launches the desktop app.

---

## 🌍 Languages

The native page and sidebar follow Orca’s locale and appearance. The separate dashboard tab inherits the language when opened and has its own theme switch.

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

You can also override the language manually anytime in **Settings → Plugins → Pulse Monitor for Orca → Language**.

---

## ⚙ Settings & Commands

### Settings

| Key | Default | Description |
| --- | --- | --- |
| `language` | `auto` | Dashboard UI language (`auto` follows Orca's UI locale, or pick any of the 8 supported languages). |
| `refreshIntervalSec` | `2` | Live polling interval in seconds (`1–30`) for token speed and local machine metrics. |
| `currency` | `USD` | Currency for estimated token costs (`USD` `$` or `CNY` `¥`). |
| `remoteProbeEnabled` | `false` | Enable discovery and probes for SSH, WSL, remote Orca environments, and configured HTTP telemetry peers. |
| `remoteProbeTimeoutSec` | `4` | Per-machine timeout (`2–15` seconds) for remote telemetry probes. |
| `orcaCliPath` | `""` | Optional custom path to the `orca` CLI executable (leave empty for auto-detection). |
| `enablePeerTelemetryServer` | `false` | Share machine metrics and the Token dashboard with approved viewers or devices using the Bearer token. |
| `peerTelemetryLoopbackOnly` | `false` | Restrict sharing to `127.0.0.1` and skip LAN announcements for SSH forwarding. |
| `peerTelemetryPort` | `19680` | TCP port used when `enablePeerTelemetryServer` is enabled. |

### Budgets and alerts

Open **Settings → Plugins → Pulse Monitor for Orca**. All alerts start disabled. Set a token or cost limit to show budget progress on the local dashboard. These totals include all local agents regardless of the current filters. Reaching a limit sends a notification and leaves running work untouched.

| Key | Default | Behavior |
| --- | --- | --- |
| `dailyTokenLimit` / `monthlyTokenLimit` | `0` | Token limits per local calendar day and month. |
| `botFailureAlerts` | `false` | Notify on new local Bot automation failures. Existing failures are skipped at startup. |
| `botWaitingMinutes` | `0` | Remind once after this many minutes of uninterrupted waiting for input or permission. Zero disables it. |
| `dailyCostLimitUsd` / `monthlyCostLimitUsd` | `0` | Daily and monthly estimated cost limits in whole USD, independent of the display currency. |
| `botSpikePercent` | `0` | Growth in a bot’s tokens today over all of yesterday. Use `100` for a doubling. Bots without yesterday’s usage are skipped. |
| `cpuAlertPercent` / `memoryAlertPercent` | `0` | CPU and memory thresholds for monitored hosts with full metrics. |
| `resourceAlertDurationSec` | `60` | Seconds a resource must stay at or above the threshold. |
| `machineStatusAlerts` | `false` | Notice when a machine goes offline or comes back. |
| `alertCooldownMin` | `30` | Cooldown for each machine, Bot or task by alert type. Budget and growth alerts fire once per period during a plugin run. |

### Commands

| Command ID | Title | Description |
| --- | --- | --- |
| `pulse-monitor.openPage` | **Pulse Monitor: Open Monitor** | Open the native page from the status bar. Go to the longest waiting Bot when one needs input. |
| `pulse-monitor.openBots` | **Pulse Monitor: Monitor Bots** | Open the local Bot monitor. |
| `pulse-monitor.openWide` | **Pulse Monitor: Open Separate Dashboard Tab** | Open the classic dashboard in a separate Orca tab. |
| `pulse-monitor.refresh` | **Pulse Monitor for Orca: Refresh Telemetry Now** | Forces an immediate refresh of all token logs, SQLite caches, and machine probes. |

---

## 🔒 Privacy & Permissions

Pulse Monitor collects usage and resource metrics locally. It does not send analytics to third parties.

- **Local data.** The worker reads `orca-profile-index.json`, `orca-codex-usage.json`, and the read-only SQLite databases `profile-state.db` and `agent-session-domain.db`. It reads local session logs under `~/.codex/sessions/` and `~/.claude/projects/`. It looks for `avatar.*` in bot workspaces and `~/.orca/bots/*/`. With remote discovery enabled it also reads `orca-devices.json`. If the environment command fails, it supplements the host list with IDs, names, platforms and a loopback indicator from `orca-environments.json`. It never uses the pairing credentials or connects to the addresses in that file.
- **Bot status.** The worker reads local task definitions, run outcomes, timestamps and chat states. The page and CSV omit prompts, message text, tool arguments, raw errors and run output. The local run timeline and waiting status stay off the LAN usage endpoint. Optional desktop notifications can contain Bot or task names.
- **System commands.** Depending on the platform, the worker may run `orca` for opening the native page, diagnostics and discovery, `sqlite3` as a read-only fallback, and `vm_stat`, `sysctl`, `netstat`, `df` and `iostat` for resource metrics. Linux also uses `/proc/meminfo` and `/proc/net/dev`. On macOS, `sips` may create a temporary avatar thumbnail that the worker removes after reading.
- **Remote monitoring.** Only after opt-in can the worker run `ssh` or `wsl` for system metrics, query remote Orca environments, or contact configured HTTP peers. The peer client and panel accept only inline Base64 PNG, JPEG and WebP avatars. The panel never loads a peer-supplied image URL.
- **Separate tab.** The classic dashboard starts its server when invoked through `pulse-monitor.openWide`. It listens at a random port on `127.0.0.1`. A random session token protects the page, API and event stream.
- **LAN sharing.** Sharing is off by default. The host answers discovery requests only during pairing, returning its name, port and the search nonce. Viewers sign requests with their own Ed25519 keys and need explicit approval on the host to read data. Manual connections still accept the original 128-bit Bearer token. Revoking a viewer does not invalidate that token.

The LAN endpoint uses unencrypted HTTP. Share it only on a trusted network and keep its token private. An authorized viewer can read machine metrics, bots, avatars, project paths, models, automation IDs, names and usage, plus session IDs and tool names for a selected day. Details exclude automation prompts, message text, tool arguments and results. Budgets and alert thresholds stay local.

### Requested Capabilities

| Capability | Purpose |
| --- | --- |
| `workspace:read` | Map token sessions and memory diagnostics to Orca projects and worktrees. |
| `workspace:write` | Support the **Open in Orca** button inside bot/project detail drawers. |
| `agent:read` | Receive live `agent.status.changed` events for instant active-stream updates. |
| `history:read` | Read local agent session metadata and token counts from Orca Host API. |
| `storage:own` | Persist view preferences, pinned Bots, probe settings, approved viewer names and public keys, and the manual LAN token. |
| `secrets:own` | Keep the viewer's private signing key in Orca's encrypted store. |
| `settings:own` | Read plugin settings (language, polling interval, currency, remote probe options). |
| `notifications:show` | Display command feedback and enabled Bot, budget, resource and device alerts. |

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

### Offline preview and UI checks

The preview needs only Node.js. It bundles the actual panel, styles and scripts with a sample Orca bridge into a single HTML file. It never reads local usage, contacts a machine or opens a real workspace.

```bash
node scripts/preview.cjs /tmp/pulse-preview.html
node scripts/gallery.cjs check
```

Open the generated file in a browser. It starts on the Bot monitor. Append `?side&lang=en` to preview the sidebar or `?view=automations&theme=dark&lang=en` to inspect automations. Use `?test&view=bots&pending` and `?test&view=machines&empty` for loading and empty states.

---

## 📄 License

[MIT](./LICENSE) © 2026 [DeaglePC](https://github.com/DeaglePC)
