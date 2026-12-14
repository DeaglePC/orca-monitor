<div align="center">

<img src="./assets/banner.svg" alt="Orca Monitor" width="100%" />

# Orca Monitor

**专为 [Orca](https://onorca.dev) 打造的实时 Token 消耗、生成速度（`tok/s`）与多机器 CPU / 内存 / 网络 / 磁盘监控看板插件。**

<p>
  <a href="./README.md">English</a> ·
  <a href="./README.zh-CN.md"><strong>简体中文</strong></a>
</p>

<p>
  <img src="https://img.shields.io/badge/Orca_Plugin-v1.4.291+-38bdf8?style=for-the-badge" alt="Orca Plugin" />
  <img src="https://img.shields.io/badge/TypeScript-Strict-3178c6?style=for-the-badge&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Dependencies-Zero-10b981?style=for-the-badge" alt="Zero Dependencies" />
  <img src="https://img.shields.io/badge/i18n-8_Languages-8b5cf6?style=for-the-badge" alt="8 Languages" />
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-f59e0b?style=for-the-badge" alt="MIT License" /></a>
</p>

<p>
  <a href="#-界面预览">界面预览</a> ·
  <a href="#-核心功能">核心功能</a> ·
  <a href="#-架构设计">架构设计</a> ·
  <a href="#-安装方式">安装方式</a> ·
  <a href="#-多机器监控配置">多机器监控</a> ·
  <a href="#-多语言支持">多语言</a> ·
  <a href="#-设置与命令">设置与命令</a> ·
  <a href="#-隐私与权限说明">隐私与权限</a>
</p>

</div>

---

## 📸 界面预览

<p align="center">
  <img src="./assets/cover.jpg" alt="Orca Monitor — Token 消耗与多机器监控总览" width="100%" />
</p>

<table>
  <tr>
    <td align="center" width="50%">
      <img src="./assets/screenshots/01-dashboard-dark-en.jpg" alt="Token 看板（深色主题 · 英文）" width="100%" /><br/>
      <sub><strong>Token 看板（深色 · EN）</strong> — 指标条、平滑单调曲线、实时活跃流、占比分布条与带头像/品牌 Logo 的 Bot 排行表</sub>
    </td>
    <td align="center" width="50%">
      <img src="./assets/screenshots/02-machines-dark-en.jpg" alt="多机器资源监控" width="100%" /><br/>
      <sub><strong>多机器监控</strong> — 统一查看本机 macOS、Linux SSH 与 Windows 局域网节点的 CPU、内存、网络、磁盘与 Orca 进程占用</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="./assets/screenshots/03-dashboard-bento-zh.jpg" alt="Bento 头像网格视图（简体中文）" width="100%" /><br/>
      <sub><strong>Bento 头像网格（简体中文 · 自动跟随 Orca 语言）</strong> — Bot 数量多时同样清爽舒展，支持表格与网格一键切换</sub>
    </td>
    <td align="center" width="50%">
      <img src="./assets/screenshots/04-dashboard-light-en.jpg" alt="Token 看板（浅色主题）" width="100%" /><br/>
      <sub><strong>深浅主题自动同步</strong> — 自动跟随 Orca 桌面端的深色与浅色外观</sub>
    </td>
  </tr>
</table>

---

## ✨ 核心功能

| 能力 | 说明 |
| --- | --- |
| **📊 按 Bot / 按项目 / 按模型统计 Token** | 聚合 Orca 原生对话数据库（`agent-session-domain.db`）、Codex（`orca-codex-usage.json` + `~/.codex/sessions`）、Claude Code（`~/.claude/projects`）与 Orca Host API 会话数据，自动去重避免流式重复计数。 |
| **🧩 Token 消耗占比（工具调用 · 思考推理 · LLM · Top 工具）** | 内置三模式 **Token 消耗占比** 卡片：**按来源构成**（基于真实会话载荷比例拆分「工具调用 / 思考推理 / LLM 回复 / 用户输入 / 系统与指令」）、**按计费项**（精确 API 账单拆分「缓存读取 / 新增输入 / 模型输出 / 缓存写入」）与 **Top 工具排行**（细化到 `write_file`、`execute`、`edit_file`、`shell`、`read_file` 等具体工具的调用次数与 Token 占比）；点击任意 Bot 或项目行还可查看该实体的专属消耗构成条。 |
| **⚡ 实时生成速度（`tok/s`）** | 严格基于模型真实生成输出（`outputTokens / sec`）的滑动窗口实时测速（不受缓存上下文或工具输出字节影响），支持活跃流头像标签、近 2 分钟实时波形、均速与峰值统计，并在 Orca 底部状态栏常驻显示。 |
| **📈 平滑曲线图与 53 周热力图** | 采用 Fritsch–Carlson 单调三次贝塞尔平滑曲线（支持曲线 / 柱状图一键切换）、悬浮毛玻璃明细卡片、可展开的「新增输入 / 输出 / 缓存写入 / 缓存读取」抽屉，以及年度活跃热力图。 |
| **🎨 真实 Bot 头像与引擎品牌 Logo** | 自动读取 `~/.orca/bots/*/avatar.*` 真实 Bot 头像并做轻量缩略缓存，内置 **Antigravity、Codex (OpenAI)、Claude、Gemini、OpenCode** 纯矢量品牌 Logo，窄侧栏也能完整显示模型名。 |
| **🗂 清爽列表与 Bento 网格双视图** | 专为多 Bot（18+）场景设计：顶部 Top 5 堆叠占比条 + 单一表面极细分割线表格 + 默认 Top 8 折叠展开，支持搜索、排序、行内明细抽屉，以及一键切换 **Bento 头像网格**。 |
| **🖥 全机器资源监控 + 远程局域网 Token 看板** | 实时监控全部 Orca 机器的 **CPU、内存、网络（↓/↑）与磁盘（容量 + I/O + IOPS）**（支持本机、`orca host list`、`orca environment list`、已配对设备及自定义 SSH / LAN 探针），**并支持在 Token 看板直接切换查看任意局域网远程机器**（例如在 Windows 上实时查看 Mac Mini 的全部 Bot、真实头像、实时 `tok/s`、趋势与热力图）！ |
| **🌍 8 国语言 · 自动跟随 Orca 语言** | 直接读取并实时跟随 `window.orca.locale`，支持 **English、简体中文、繁體中文、日本語、한국어、Deutsch、Français、Español**，切换 Orca 界面语言后看板与大屏自动同步。 |
| **🖼 侧边栏 + 全宽大屏双形态** | 右侧边栏响应式面板；点击右上角 **大屏** 按钮（或点击底部状态栏）即可在 Orca 标签页中通过本机回环服务（`127.0.0.1` + 会话 Token 校验）打开全宽大屏视图。 |
| **📦 零外部依赖 + CSV 导出** | 纯 TypeScript + 原生 HTML/CSS/SVG 实现，零第三方 npm 依赖、零构建步骤；支持一键导出 Bot / 项目 / 模型统计为 CSV。 |

---

## 🏗 架构设计

```mermaid
flowchart LR
    subgraph Sources["本地与远程数据源"]
        DB["Orca SQLite 数据库<br/>(只读模式)"]
        LOGS["Codex &amp; Claude<br/>JSONL 日志"]
        LOCAL["本机系统采集<br/>(macOS / Linux / Win)"]
        REMOTE["SSH · WSL · 远程环境<br/>与 LAN 探针节点"]
    end

    subgraph Worker["Orca Trusted Worker (src/worker.ts)"]
        TC["TokenCollector<br/>(多源去重 + 实时 tok/s)"]
        MC["MachineCollector<br/>(CPU · 内存 · 网络 · 磁盘)"]
        AV["BotAvatarLoader<br/>(头像缩略缓存)"]
        WS["WideDashboardServer<br/>(127.0.0.1 回环 + SSE)"]
    end

    subgraph UI["Orca 界面入口"]
        PANEL["右侧边栏面板<br/>(src/panel.html)"]
        WIDE["全宽大屏标签页<br/>(Wide Dashboard)"]
        BAR["状态栏实时指示<br/>(tok/s · CPU · RAM)"]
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

## 🚀 安装方式

### 方式一：直接从 GitHub 安装（推荐）

需要 **Orca v1.4.291+**，并已在「设置 → 插件」中开启插件系统：

```bash
# 1. 查看插件声明的权限并获取授权指纹
orca plugin install DeaglePC/orca-monitor --json

# 2. 确认权限后，使用返回的 --approve 指纹完成安装
orca plugin install DeaglePC/orca-monitor --approve <fingerprint> --json
```

后续一键更新到最新 Tag 版本：

```bash
orca plugin update DeaglePC.pulse-monitor --json
```

### 方式二：从本地目录安装

```bash
git clone https://github.com/DeaglePC/orca-monitor.git
cd orca-monitor

orca plugin validate . --json
orca plugin inspect . --json
orca plugin install . --approve <fingerprint> --json
```

安装完成后，在 Orca 右侧边栏打开 **Orca Monitor** 面板（或运行 `orca plugin open DeaglePC.pulse-monitor --panel monitor-dashboard`），点击状态栏或面板右上角「大屏」即可打开全宽看板。

---

## 🖥 多机器监控配置

Orca Monitor 会自动发现当前 Orca 关联的所有机器：

1. **本机（Local）**：零配置自动采集 macOS / Linux / Windows 的 CPU、内存、网络、磁盘，以及 Orca 主进程 / 渲染进程和各 Worktree 的内存占用（`orca diagnostics memory`）。
2. **SSH / WSL 主机**：自动读取 `orca host list`，通过非交互式 SSH（`BatchMode=yes`）定时采集指标。
3. **远程 Orca 环境**：自动读取 `orca environment list` 中已保存的远程环境。
4. **跨平台局域网节点（机器监控 + 远程 Token 看板，如 Windows 看 Mac Mini）**：
   - **SSH 模式**（Linux / macOS）：填写 SSH 别名或 `user@host`，实时采集 CPU / 内存 / 网络 / 磁盘。
   - **LAN Telemetry HTTP 模式**（Windows ↔ macOS ↔ Linux 双向支持）：
     1. 在被查看的机器（如 **Mac Mini**）的「设置 → 插件 → Orca Monitor」中开启 **Expose LAN Telemetry & Token Endpoint**。
     2. 打开 Mac Mini 的「机器监控」页，在顶部 LAN 提示条中直接点击 **复制地址** 和 **复制 Token**。
     3. 在查看端（如 **Windows**）点击「添加机器」（或直接在 Token 看板右上角机器下拉框选择 **+ 添加局域网机器…**），选择 **LAN Telemetry HTTP**，粘贴地址与 Token 并点击「保存并立即采集」。
     4. 随后即可在 Token 看板顶部切换为 **Mac Mini**（或在机器卡片上点击 **查看 Token**），实时查看 Mac Mini 的全部 Bot（含真实头像）、项目、模型、趋势曲线、热力图与实时 `tok/s`，并支持导出远程机器的 CSV。

---

## 🌍 多语言支持

插件默认配置为 **`auto`（自动跟随 Orca）**，会实时读取 `window.orca.locale`，切换 Orca 语言后侧边栏面板和全宽大屏均自动切换，无需手动设置。

支持以下 8 种语言：

- `en` — English
- `zh-CN` — 简体中文
- `zh-TW` — 繁體中文
- `ja` — 日本語
- `ko` — 한국어
- `de` — Deutsch
- `fr` — Français
- `es` — Español

如需单独指定语言，也可在 **设置 → 插件 → Orca Monitor → Language / 界面语言** 中手动覆盖。

---

## ⚙ 设置与命令

### 插件设置

| 配置项 | 默认值 | 说明 |
| --- | --- | --- |
| `language` | `auto` | 界面语言，默认自动跟随 Orca 语言，也可手动指定 8 种语言之一。 |
| `refreshIntervalSec` | `2` | 实时速度与本机资源采样间隔（1–30 秒）。 |
| `currency` | `USD` | 预估费用显示币种（`USD $` / `CNY ¥`）。 |
| `remoteProbeEnabled` | `true` | 是否自动采集 SSH、WSL、远程环境及已配置的 LAN 探针节点。 |
| `remoteProbeTimeoutSec` | `4` | 单台远程机器探测超时时间（2–15 秒）。 |
| `orcaCliPath` | `""` | 可选自定义 `orca` CLI 路径，留空自动检测。 |
| `enablePeerTelemetryServer` | `false` | 可选开启本机局域网探针端点，供局域网内其他 Orca Monitor 携带 Bearer Token 采集本机指标。 |
| `peerTelemetryPort` | `19680` | 开启局域网探针端点时监听的 TCP 端口。 |

### 命令面板

| 命令 ID | 名称 | 说明 |
| --- | --- | --- |
| `pulse-monitor.openWide` | **Orca Monitor: Open Wide Dashboard** | 在 Orca 新标签页打开全宽大屏看板（点击状态栏亦可触发）。 |
| `pulse-monitor.refresh` | **Orca Monitor: Refresh Telemetry Now** | 立即强制刷新全部 Token 统计与机器状态。 |

---

## 🔒 隐私与权限说明

- **100% 本地运行**：不向任何第三方服务器上传日志、对话、Token 或硬件指标。
- **只读数据库访问**：所有 Orca SQLite 数据库均以 `{ readOnly: true }` 只读方式打开。
- **面板内零外网请求**：所有矢量 Logo、图表、样式和 Bot 头像均在本地沙箱内渲染。
- **安全回环大屏**：全宽大屏仅监听 `127.0.0.1` 随机空闲端口，并对每个页面、API 和 SSE 连接校验随机会话 Token。
- **按需开启 LAN 探针**：默认关闭；手动开启后，所有 `/telemetry`、`/tokens`、`/tokens/tick`、`/avatars` 接口均严格校验 128 位 Bearer Token。

### 权限清单

| 权限 | 用途 |
| --- | --- |
| `workspace:read` | 读取项目与工作区列表，将 Token 消耗与内存诊断映射到具体项目。 |
| `workspace:write` | 支持详情抽屉中「在 Orca 中打开」快速跳转对应工作区。 |
| `agent:read` | 订阅 `agent.status.changed` 事件，实时感知活跃生成流。 |
| `history:read` | 通过 Orca Host API 读取本机会话元数据与 Token 统计。 |
| `storage:own` | 保存用户自定义的远程机器配置与局域网探针 Token。 |
| `settings:own` | 读取插件设置（语言、刷新频率、币种、远程探测开关等）。 |
| `notifications:show` | 显示命令执行反馈通知。 |

---

## 🛠 开发与测试

```bash
# 校验插件清单与官方规范
orca plugin validate . --json

# 运行单元测试（含采集器、计费、Worker RPC 与 8 语言 i18n 完整性校验）
orca plugin test . --json

# 查看插件贡献项、权限与内容哈希
orca plugin inspect . --json

# 本地热重载开发
orca plugin dev watch .
```

---

## 📄 开源协议

[MIT](./LICENSE) © 2026 [DeaglePC](https://github.com/DeaglePC)
