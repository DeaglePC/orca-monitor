<div align="center">

<img src="./assets/banner.svg" alt="Pulse Monitor for Orca" width="100%" />

# Pulse Monitor for Orca

**在 [Orca](https://orca.dev) 全页查看哪些 Bot 在等你、哪些任务失败了，以及费用花在哪些会话上。右侧栏可随时查看本机概况。**

<p>
  <a href="./README.md">English</a> ·
  <a href="./README.zh-CN.md"><strong>简体中文</strong></a>
</p>

<p>
  <img src="https://img.shields.io/badge/Orca_Plugin-v1.4.330+-38bdf8?style=for-the-badge" alt="Orca Plugin" />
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

所有画面均使用模拟数据。点击截图查看原图，或按下方开发说明生成可交互的离线预览。

<table>
  <tr><th width="50%">Bot 监控与实时吞吐</th><th width="50%">自动化执行记录与费用</th></tr>
  <tr><td valign="top"><a href="./assets/screenshots/bots-light-zh-CN.jpg"><img src="./assets/screenshots/bots-light-zh-CN.jpg" width="100%" alt="Bot 监控与实时吞吐" /></a></td><td valign="top"><a href="./assets/screenshots/automations-dark-en.jpg"><img src="./assets/screenshots/automations-dark-en.jpg" width="100%" alt="自动化执行记录与费用" /></a></td></tr>
  <tr><th width="50%">按天追溯会话与任务</th><th width="50%">多机监控与同步采样</th></tr>
  <tr><td valign="top"><a href="./assets/screenshots/sessions-light-zh-CN.jpg"><img src="./assets/screenshots/sessions-light-zh-CN.jpg" width="100%" alt="按天追溯会话与任务" /></a></td><td valign="top"><a href="./assets/screenshots/machines-dark-en.jpg"><img src="./assets/screenshots/machines-dark-en.jpg" width="100%" alt="多机监控与同步采样" /></a></td></tr>
  <tr><th width="50%">用量趋势与构成</th><th width="50%">按 Bot 查看费用变化</th></tr>
  <tr><td valign="top"><a href="./assets/screenshots/dashboard-dark-en.jpg"><img src="./assets/screenshots/dashboard-dark-en.jpg" width="100%" alt="用量趋势与构成" /></a></td><td valign="top"><a href="./assets/screenshots/dashboard-light-en.jpg"><img src="./assets/screenshots/dashboard-light-en.jpg" width="100%" alt="按 Bot 查看费用变化" /></a></td></tr>
</table>

[查看 1.7.1 的界面图库](https://github.com/DeaglePC/orca-monitor/blob/v1.7.1/README.zh-CN.md#-界面预览)

---

## ✨ 核心功能

### 先找到需要处理的 Bot

1. 在 Orca 左侧打开 **Monitor**，选 **Bot 监控**。在「本机」和「全部引擎」下能看到完整的本机状态。状态栏出现等待数时，点击即可定位等得最久的 Bot。
2. 选 **需关注** 查看等待输入或权限、最近一轮对话在 24 小时内失败、所选时段内任务最后一次执行失败的 Bot。可按 Bot、模型或任务名搜索，置顶常用 Bot。**在 Orca 中打开** 会定位到本机工作区。
3. 选中 Bot 查看对话数、实时速度、用量、缓存和关联任务。点击任务进入 **自动化**，查看启用状态、下次计划、最近六次执行和所选时段的完成率。
4. 点击 **查看最近用量会话**，打开最近产生用量的那一天，列表只保留对应 Bot 或任务。全页单独记住筛选条件和位置，返回时可以接着看。

在 Bot 曲线上移动鼠标，或聚焦曲线后按左右键，查看最近最多 24 次采样。横轴按采样顺序排列。**已等待** 从 Orca 报告的状态开始时间起算，缺少该时间时，从插件第一次观察到等待起算。一个终端完成任务后，其他终端未处理的等待仍会保留。

运行状态综合 Orca 事件、工作区、活跃对话和实时输出。没有任务执行记录时会标注数据缺失。选择单个引擎或远程来源时，只显示该范围能提供的用量，无法确定的状态显示为未知。

### 从一个峰值找到当天的会话

1. 在 **用量分析** 选择机器、引擎和时间范围。展开 **费用变化**，分别按 Bot、项目和模型查找涨跌最明显的条目。中线左侧表示费用下降，右侧表示上升。同一笔费用可能同时归于 Bot 和模型，不能跨维度相加。
2. 选择 **总 Token 消耗**、**预估费用** 或 **缓存命中率**，悬停查看明细。点击 **峰值** 可直接打开该指标峰值当天的会话。点击趋势图上的点、柱子或热力图中的日期，查看该自然日的消耗构成和排行。顶部指标卡保留原来的时间范围。
3. 进入 **会话**，在七天图表上切换日期和费用或 Token 指标，选择一行查看当日占比、任务明细、工具名和会话 ID。点击 **在 Orca 中打开** 优先定位仍在运行的本机终端，否则打开关联工作区。
4. 点击 **清除日期** 或按 `Esc` 返回。趋势图和热力图也支持方向键选点、回车确认。

### 查看 Bot 定时任务用量

**上次执行失败** 对应导航上的红色数字，统计所选时段内最后一次执行失败的任务。**时段内有失败** 还包括后来成功的任务。两个数字都按任务计数。点选时间线上的标记，或使用左右键，可查看对应执行的时间、触发方式和结果。

**自动化** 将调度记录与用量分开统计。完成率按完成数除以完成数与失败数之和计算。跳过、取消、运行中、待执行和未知状态不计入分母。没有归属用量的任务也能显示执行结果。任务名称相同时，插件按 Bot 和任务 ID 区分。

在 **Bot** 中搜索任务名称，展开对应的 Bot，即可按任务查看定时执行、手动运行的次数、Token 和预估费用。选择某天后，还能在 **会话** 中查看当天的任务明细。远程查看时，两端都需要支持任务统计。

插件按每一轮的运行标记归属用量，同一次执行发出的多次请求只计一次运行。普通对话和无法匹配任务的用量保留在总量中，有任务明细时列在「其他用量」。Bot 和会话 CSV 保留每个条目一行，末尾增加定时用量、自动化总量和任务明细（JSON）。分享前请检查任务名称。

### 看懂数字

| 项目 | 统计方式 |
| --- | --- |
| 数据源 | 汇总 Orca 只读数据库、Host API、Codex 和 Claude Code 日志。引擎、会话或线程、轮次或消息 ID 匹配时，以引擎日志的用量替代同一轮的估算。缺少标识时可能无法完整去重。仅提供整场会话总量的记录按最后活动日归档。 |
| 环比 | 今日对比昨日截至同一时刻的用量，其他有限时间段对比前一个等长时段。全部历史或基数为零时省略涨跌幅。速度比较均速，命中率比较百分点。 |
| 速度 | 实时速度以生成的输出 Token 计量。实线是当前速度，虚线是最近 5 次采样的移动平均。状态栏始终显示本机状态。 |
| 日历 | 热力图独立显示最近 53 周，支持横向滚动。以来源机器的时区划分日期，第一条已知记录之前显示斜线。旧版远端缺少时区时使用查看端时间。 |
| 构成与工具 | 按来源构成依据会话载荷比例估算，计费项显示输入、输出与缓存读写量。工具排行按工具消耗计算占比。会话明细中的工具名来自整场会话，模型为所选日消耗最多的模型。 |
| 预估费用 | 按 [内置价格表](./src/pricing.ts) 计算，未知模型可能使用默认价。缓存节省额为等量普通输入与缓存读取的估算价差，不含缓存写入。人民币显示按 1 USD = 7.2 CNY 固定换算，实际账单以服务商为准。 |

### 侧栏与导出

侧栏概览显示本机今日用量、需关注的 Bot、最近失败的任务、预算和机器异常。点击条目可以在全页定位。展开侧栏详情仍可独立筛选，按费用、实时速度或最近活动排序，切换图表和布局。

CSV 包含当前筛选和搜索命中的所有行，包括折叠行。从 Bot 或任务打开会话时，导出保留这层筛选。多个 Bot 或项目共用同一会话时，总表仍只显示一行，从 Bot 进入时只计算该 Bot 在这场会话中的用量。费用采用 USD，执行时间使用 UTC。机器页导出设备状态和资源指标。分享前请检查 Bot、任务、机器名称和会话 ID。

---

## 🏗 架构设计

原生全页 `monitor-page` 和侧栏 `monitor-dashboard` 共用一个 worker。两者通过 Orca 面板接口读取快照和实时采样，分别保存视图状态。全页和侧栏无需启动本机网页服务。独立标签页和局域网共享各自按需开启。

首次打开时，历史日志在后台索引。可先看已取得的 Bot 状态和机器指标，用量汇总完成后再开放导出。之后按文件增量读取，复用未变化会话的统计。手动刷新会重新检查用量来源。数据库暂时无法读取时，已打开的面板保留最后一次成功的统计并标明数据过期。大型快照按面板分段传输，传输期间使用同一份快照。

---

## 🚀 安装方式

**2.0 需要 Orca 1.4.330 或更高版本**。在「设置 → 插件」中开启插件。旧版 Orca 可继续使用 [1.7.1](https://github.com/DeaglePC/orca-monitor/tree/v1.7.1)。通过 `orca plugin list` 查看实际插件键。

### 使用本地 2.0

进入解压后的目录或本仓库，先运行以下只读检查。

```bash
orca plugin validate . --json
orca plugin inspect . --json
```

- 已从这个目录安装过插件时，运行 `orca plugin update local.pulse-monitor --json`。请核对安装源目录，更新命令读取原目录。
- 首次安装时，运行 `orca plugin install . --json`。检查权限，确认信任此插件后，再用返回的指纹执行 `orca plugin install . --approve <fingerprint> --json`。

安装后在左侧打开 **Monitor**，右侧栏可选 **Pulse Monitor for Orca**。也可运行 `orca plugin open local.pulse-monitor --panel monitor-page`。如果命令无法跳转，可直接点击左侧图标，并在设置中检查 `orcaCliPath`。

### 从 GitHub 安装已发布版本

GitHub 安装使用已发布的版本。若希望试用尚未发布的改动，请使用上面的本地目录。

```bash
# 1. 查看插件声明的权限并获取授权指纹
orca plugin install DeaglePC/orca-monitor --json

# 2. 确认权限后，使用返回的 --approve 指纹完成安装
orca plugin install DeaglePC/orca-monitor --approve <fingerprint> --json
```

后续可用以下命令更新到最新的兼容版本。

```bash
orca plugin update deaglepc.pulse-monitor --json
```

---

## 🖥 多机器监控配置

全页默认分栏，异常机器优先。选择一台在线机器，拖动采样历史时间条、点击任意曲线或使用左右方向键，可同时查看一个采样时刻的 CPU、内存、网络与磁盘 I/O。采集器保留最近 60 个样本。点击时间旁的返回按钮恢复最新样本。也可切换卡片和紧凑列表。

开启「异常优先」可优先查看离线、数据过期或高负载设备。仅能读取 Orca 进程的机器单独标注，不计入整机资源汇总。保存前可单独测试 SSH 或 LAN 连接。远端掉线时，已加载的历史数据保留，实时速度显示为「—」。

自动发现的机器如果还没绑定探针，可点击 **隐藏**。这台查看端会停止探测该条目，并将它从列表和统计中移除。刷新或重启后仍然生效，原有的 Orca 配对和主机配置会保留。如需重新监控，展开列表上方的 **已隐藏的机器**，点击对应的 **恢复**。

**从 v1.6.3 起，远程发现和探测默认关闭。** 如需查看其他机器，请在查看端进入「设置 → 插件 → Pulse Monitor for Orca」，开启 **Probe Remote Machines**。开启后，插件会定期查询 Orca 中配置的主机、远程环境和已保存的 HTTP 节点。本机监控无需开启此选项。向局域网共享本机数据有独立开关。

1. **本机（Local）**：零配置自动采集 macOS / Linux / Windows 的 CPU、内存、网络、磁盘，以及 Orca 主进程 / 渲染进程和各 Worktree 的内存占用（`orca diagnostics memory`）。
2. **SSH / WSL 主机**：开启后从 `orca host list` 发现主机。SSH 采用非交互模式（`BatchMode=yes`）并严格校验主机密钥（`StrictHostKeyChecking=yes`）。请在首次探测前自行核验并信任主机密钥。遇到未知或变更的密钥，插件会拒绝连接。WSL 按已配置的发行版名称采集。
3. **远程 Orca 环境**：从 `orca host list` 和 `orca environment list` 识别查看端已保存的服务器，按环境 ID 去重。「已配对」统计这些服务器和连接到本机的 Orca 桌面端。配对后可通过 Orca 获取进程诊断，整机指标需另行绑定 SSH 或 LAN 探针。
4. **跨平台局域网节点（机器监控 + 远程 Token 看板，如 Windows 看 Mac Mini）**：
   - **SSH 模式**（Linux / macOS）：填写 SSH 别名或 `user@host`，实时采集 CPU / 内存 / 网络 / 磁盘。
   - **LAN Telemetry HTTP 模式**（Windows ↔ macOS ↔ Linux 双向支持）：
     1. 在被查看的机器（如 **Mac Mini**）的「设置 → 插件 → Pulse Monitor for Orca」中开启 **Expose LAN Telemetry & Token Endpoint**。
     2. 两端都安装支持局域网配对的版本后，在 Mac 的「机器」页点击 **允许配对**。在两分钟内，到已开启远程探测的 Windows 上点击 Mac 卡片的 **连接 LAN**，或点击 **发现局域网**，选中 Mac 并点击 **配对连接**。
     3. 核对两台电脑上的验证码。相同时在 Mac 上点 **允许**，Windows 自动保存连接。地址不变时，重启后也无需再配对。可在 Mac 的「已授权设备」中单独撤销。
     4. 随后即可在 Token 看板顶部切换为 **Mac Mini**（或在机器卡片上点击 **查看 Token**），实时查看 Mac Mini 的全部 Bot（含真实头像）、项目、模型、趋势曲线、热力图与实时 `tok/s`，并支持导出远程机器的 CSV。

发现功能使用私有 IPv4 网络上的 UDP 组播（端口 19681），并参考 Orca 已保存的直连地址。若网络拦截组播，可在「添加机器 → LAN Telemetry HTTP」填入共享端地址并点击「配对连接」。旧版仍可使用「复制地址」和「复制 Token」手动连接。

### 通过 SSH 隧道查看整机指标和 Token

「已配对 · 暂无采样」表示插件读到了 Orca 配对记录。只转发 Orca 的配对端口时，最多可查看 Orca 进程信息。只需整机指标时，直接点击 **绑定探针 → SSH**，填入能免交互登录远端的 SSH 别名或 `user@host`。

1. 在远端的 Pulse Monitor 设置中，先开启 **SSH Tunnel Only (127.0.0.1)**，再开启 **Expose LAN Telemetry & Token Endpoint**。这样只监听本机回环地址，不发布局域网发现信息。
2. 保持原 Orca 隧道，在查看端另开一个终端。把 `user@host` 换成运行 Pulse Monitor 的远端机器的 SSH 登录目标，运行以下命令并保持窗口打开。如果共享端改过端口，把右侧的 `19680` 换成实际值。

   ```sh
   ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:29680:127.0.0.1:19680 user@host
   ```

3. 远端「机器」页点 **允许配对**。两分钟内在查看端原机器卡片点 **连接隧道**，填本地端口 `29680`，点 **配对连接**。两端验证码一致后，在远端点 **允许**。下次用相同本地端口重新建立隧道即可。

查看端使用 v1.7.1 时，可在原卡片点 **绑定探针 → LAN Telemetry HTTP**，填 `http://127.0.0.1:29680` 和共享端的 Token 手动保存。旧版共享端会监听局域网，请仅在可信网络中启用。

**Windows 能连上 Mac，机器页却没有 Mac？** 在 Windows 上运行 `orca environment list`。如果能看到 Mac，请确认已开启 **Probe Remote Machines**，在 **Custom Orca CLI Path** 中指定 Orca 安装目录下的 `resources\bin\orca.exe`，再点「立即探测」。安装目录根部的 `Orca.exe` 用于启动桌面应用。

---

## 🌍 多语言支持

原生全页和侧栏默认跟随 Orca 的语言和外观。独立标签页继承打开时的语言，可单独切换深浅主题。

支持以下 8 种语言：

- `en` — English
- `zh-CN` — 简体中文
- `zh-TW` — 繁體中文
- `ja` — 日本語
- `ko` — 한국어
- `de` — Deutsch
- `fr` — Français
- `es` — Español

如需单独指定语言，也可在 **设置 → 插件 → Pulse Monitor for Orca → Language / 界面语言** 中手动覆盖。

---

## ⚙ 设置与命令

### 插件设置

| 配置项 | 默认值 | 说明 |
| --- | --- | --- |
| `language` | `auto` | 界面语言，默认自动跟随 Orca 语言，也可手动指定 8 种语言之一。 |
| `refreshIntervalSec` | `2` | 实时速度与本机资源采样间隔（1–30 秒）。 |
| `currency` | `USD` | 预估费用显示币种（`USD $` / `CNY ¥`）。 |
| `remoteProbeEnabled` | `false` | 是否启用远程发现及探测，覆盖 SSH、WSL、远程环境及已配置的 LAN 探针节点。 |
| `remoteProbeTimeoutSec` | `4` | 单台远程机器探测超时时间（2–15 秒）。 |
| `orcaCliPath` | `""` | 可选自定义 `orca` CLI 路径，留空自动检测。 |
| `enablePeerTelemetryServer` | `false` | 允许已授权的查看端或持有 Bearer Token 的设备读取本机指标和 Token 看板。 |
| `peerTelemetryLoopbackOnly` | `false` | 开启共享时只监听 `127.0.0.1`，跳过局域网发现，供 SSH 本地转发使用。 |
| `peerTelemetryPort` | `19680` | 开启探针端点时监听的 TCP 端口。 |

### 预算与异常提醒

前往「设置 → 插件 → Pulse Monitor for Orca」。所有提醒默认关闭。至少启用一项用量或费用上限后，本机看板会显示预算进度。预算汇总本机全部引擎，独立于页面筛选。达到阈值时只提醒，不会停止任务。

| 配置项 | 默认值 | 作用 |
| --- | --- | --- |
| `dailyTokenLimit` / `monthlyTokenLimit` | `0` | 本机自然日和自然月的 Token 上限。 |
| `botFailureAlerts` | `false` | 仅提醒本机新增的 Bot 自动化失败，启动时跳过既有失败记录。 |
| `botWaitingMinutes` | `0` | Bot 持续等待输入或授权达到设定分钟数时提醒一次，设为零关闭。 |
| `dailyCostLimitUsd` / `monthlyCostLimitUsd` | `0` | 按整数美元设置日、月预估费用上限，独立于显示币种。 |
| `botSpikePercent` | `0` | 当天 Bot 用量相对昨天全天的增幅。设为 `100` 表示增长一倍，昨日无用量时跳过。 |
| `cpuAlertPercent` / `memoryAlertPercent` | `0` | 监控机器的 CPU、内存占用百分比阈值，仅在有整机指标时生效。 |
| `resourceAlertDurationSec` | `60` | 达到阈值需持续的秒数，短暂峰值不触发提醒。 |
| `machineStatusAlerts` | `false` | 设备离线和恢复时提醒。 |
| `alertCooldownMin` | `30` | 按机器、Bot 或任务分别限制同类提醒的间隔。预算和 Bot 增幅在插件本次运行期间每周期提醒一次。 |

### 命令面板

| 命令 ID | 名称 | 说明 |
| --- | --- | --- |
| `pulse-monitor.openPage` | **Pulse Monitor: Open Monitor** | 从状态栏打开全页。如有 Bot 等待处理，直接定位到等得最久的 Bot。 |
| `pulse-monitor.openBots` | **Pulse Monitor: Monitor Bots** | 直接打开本机 Bot 监控。 |
| `pulse-monitor.openWide` | **Pulse Monitor: Open Separate Dashboard Tab** | 在单独的 Orca 标签页打开经典看板。 |
| `pulse-monitor.refresh` | **Pulse Monitor for Orca: Refresh Telemetry Now** | 立即强制刷新全部 Token 统计与机器状态。 |

---

## 🔒 隐私与权限说明

Pulse Monitor 在本地统计用量和资源指标，不向第三方发送分析数据。

- **本地数据**。插件读取 `orca-profile-index.json`、`orca-codex-usage.json`，以只读方式访问 `profile-state.db` 和 `agent-session-domain.db`，并读取 `~/.codex/sessions/` 和 `~/.claude/projects/` 下的会话日志。头像来自 Bot 工作区或 `~/.orca/bots/*/avatar.*`。开启远程发现后还会读取 `orca-devices.json`。若环境列表命令失败，插件从 `orca-environments.json` 提取 ID、名称、平台和本机转发标记，补充主机列表。插件不会使用文件里的配对凭据或连接其中的地址。
- **Bot 状态**。本机读取任务定义、执行结果、时间和对话状态。全页和 CSV 不包含提示词、对话正文、工具参数、原始报错或执行输出。执行时间线和本机等待状态不随局域网用量共享。开启提醒后，桌面通知可能显示 Bot 或任务名称。
- **系统命令**。插件使用 `orca` 打开原生页面、获取诊断信息和发现设备，必要时通过 `sqlite3` 只读查询数据库。根据系统平台，可能调用 `vm_stat`、`sysctl`、`netstat`、`df`、`iostat` 采集资源指标。Linux 还会读取 `/proc/meminfo` 和 `/proc/net/dev`。macOS 上可能使用 `sips` 生成头像临时缩略图，读取后删除。
- **远程监控**。只有开启远程探测后，插件才会调用 `ssh` 或 `wsl` 采集系统指标、查询远程 Orca 环境或连接已配置的 HTTP 节点。接收端和面板只允许 Base64 内嵌的 PNG、JPEG 或 WebP 头像，面板不会加载远端提供的图片网址。
- **独立标签页**。只有使用 `pulse-monitor.openWide` 时才启动经典看板的本机服务。服务仅监听 `127.0.0.1` 的随机端口，页面、API 和实时事件流均需校验随机会话令牌。
- **局域网共享**。默认关闭。仅在配对窗口内，插件才响应发现请求，返回设备名、端口及本次发现的随机标识。查看端使用自己的 Ed25519 密钥签名请求，需在共享端明确批准才能读取数据。手动连接仍支持原有 128 位 Bearer 令牌，撤销某台设备的配对授权不会使该令牌失效。

局域网接口使用未加密的 HTTP。请只在可信网络共享，并妥善保管令牌。获准访问的查看端可以读取机器指标、Bot、头像、项目路径、模型、自动化任务 ID、名称和用量、所选日期的会话 ID 与工具名称。明细不包含自动化提示词、消息正文、工具参数或输出。预算和提醒阈值留在本机。

### 权限清单

| 权限 | 用途 |
| --- | --- |
| `workspace:read` | 读取项目与工作区列表，将 Token 消耗与内存诊断映射到具体项目。 |
| `workspace:write` | 支持详情抽屉中「在 Orca 中打开」快速跳转对应工作区。 |
| `agent:read` | 订阅 `agent.status.changed` 事件，实时感知活跃生成流。 |
| `history:read` | 通过 Orca Host API 读取本机会话元数据与 Token 统计。 |
| `storage:own` | 保存页面偏好、置顶 Bot、远程机器配置、已授权设备的名称和公钥，以及手动连接使用的局域网探针 Token。 |
| `secrets:own` | 通过 Orca 的加密存储保存查看端的配对私钥。 |
| `settings:own` | 读取插件设置（语言、刷新频率、币种、远程探测开关等）。 |
| `notifications:show` | 显示命令结果及用户开启的 Bot、预算、异常和上下线提醒。 |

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

### 离线预览与界面检查

只需要 Node.js。预览把实际插件页面、样式、脚本和模拟的 Orca 接口写入一个 HTML 文件。它不会读取本机使用记录、连接机器或打开真实工作区。

```bash
node scripts/preview.cjs /tmp/pulse-preview.html
node scripts/gallery.cjs check
```

在浏览器中打开生成的文件。默认展示 Bot 监控。在路径后追加 `?side` 可看侧栏，`?view=automations&theme=dark&lang=zh-CN` 可看深色自动化页。`?test&view=bots&pending` 与 `?test&view=machines&empty` 用于检查加载和空数据状态。

---

## 📄 开源协议

[MIT](./LICENSE) © 2026 [DeaglePC](https://github.com/DeaglePC)
