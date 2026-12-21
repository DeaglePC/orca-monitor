<div align="center">

<img src="./assets/banner.svg" alt="Pulse Monitor for Orca" width="100%" />

# Pulse Monitor for Orca

**在 [Orca](https://orca.dev) 里点一下 Token 用量峰值，就能查看当天的会话。实时跟踪生成速度（`tok/s`）、预估费用、预算和多台机器的运行状态。**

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

下方展示了 21 个界面场景的浅色和深色截图。所有截图都使用虚构的机器、Bot 和会话数据。展开分组后可点击任一截图查看原图。

<table>
  <tr><th width="50%">浅色 · 白天</th><th width="50%">深色 · 夜晚</th></tr>
  <tr><td colspan="2" align="center"><strong>全宽看板、指标环比、趋势与消耗构成</strong></td></tr>
  <tr>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/dashboard-light-zh-CN.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/dashboard-light-zh-CN.jpg" alt="全宽看板、指标环比、趋势与消耗构成 · 浅色" width="100%" /></a></td>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/dashboard-dark-zh-CN.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/dashboard-dark-zh-CN.jpg" alt="全宽看板、指标环比、趋势与消耗构成 · 深色" width="100%" /></a></td>
  </tr>
  <tr><td colspan="2" align="center"><strong>紧凑侧栏按费用排序，金额下方保留 Token 数</strong></td></tr>
  <tr>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/sidebar-light-zh-CN.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/sidebar-light-zh-CN.jpg" alt="紧凑侧栏按费用排序，金额下方保留 Token 数 · 浅色" width="100%" /></a></td>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/sidebar-dark-zh-CN.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/sidebar-dark-zh-CN.jpg" alt="紧凑侧栏按费用排序，金额下方保留 Token 数 · 深色" width="100%" /></a></td>
  </tr>
</table>

<details><summary><strong>筛选、明细与预算</strong></summary>

<table>
  <tr><th width="50%">浅色 · 白天</th><th width="50%">深色 · 夜晚</th></tr>
  <tr><td colspan="2" align="center"><strong>机器、引擎与时间筛选，展开消耗构成和列表工具</strong></td></tr>
  <tr>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/filters-light-zh-CN.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/filters-light-zh-CN.jpg" alt="机器、引擎与时间筛选，展开消耗构成和列表工具 · 浅色" width="100%" /></a></td>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/filters-dark-zh-CN.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/filters-dark-zh-CN.jpg" alt="机器、引擎与时间筛选，展开消耗构成和列表工具 · 深色" width="100%" /></a></td>
  </tr>
  <tr><td colspan="2" align="center"><strong>输入、输出、缓存读写、环比和预计节省额</strong></td></tr>
  <tr>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/metrics-light-zh-CN.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/metrics-light-zh-CN.jpg" alt="输入、输出、缓存读写、环比和预计节省额 · 浅色" width="100%" /></a></td>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/metrics-dark-zh-CN.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/metrics-dark-zh-CN.jpg" alt="输入、输出、缓存读写、环比和预计节省额 · 深色" width="100%" /></a></td>
  </tr>
  <tr><td colspan="2" align="center"><strong>本机日预算和月预算，含临近与超限状态</strong></td></tr>
  <tr>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/budget-light-zh-CN.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/budget-light-zh-CN.jpg" alt="本机日预算和月预算，含临近与超限状态 · 浅色" width="100%" /></a></td>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/budget-dark-zh-CN.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/budget-dark-zh-CN.jpg" alt="本机日预算和月预算，含临近与超限状态 · 深色" width="100%" /></a></td>
  </tr>
</table>

</details>

<details><summary><strong>图表与峰值追踪</strong></summary>

<table>
  <tr><th width="50%">浅色 · 白天</th><th width="50%">深色 · 夜晚</th></tr>
  <tr><td colspan="2" align="center"><strong>悬停查看峰值当天的用量、速度和费用</strong></td></tr>
  <tr>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/tooltip-light-zh-CN.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/tooltip-light-zh-CN.jpg" alt="悬停查看峰值当天的用量、速度和费用 · 浅色" width="100%" /></a></td>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/tooltip-dark-zh-CN.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/tooltip-dark-zh-CN.jpg" alt="悬停查看峰值当天的用量、速度和费用 · 深色" width="100%" /></a></td>
  </tr>
  <tr><td colspan="2" align="center"><strong>选中日期后查看会话、常用工具、复制 ID 与跳转入口</strong></td></tr>
  <tr>
    <td width="50%" valign="top"><a href="./assets/screenshots/sessions-light-zh-CN.jpg"><img src="./assets/screenshots/sessions-light-zh-CN.jpg" alt="选中日期后查看会话、常用工具、复制 ID 与跳转入口 · 浅色" width="100%" /></a></td>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/sessions-dark-zh-CN.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/sessions-dark-zh-CN.jpg" alt="选中日期后查看会话、常用工具、复制 ID 与跳转入口 · 深色" width="100%" /></a></td>
  </tr>
  <tr><td colspan="2" align="center"><strong>费用柱状图与按计费项拆分的 Token 数</strong></td></tr>
  <tr>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/billing-light-zh-CN.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/billing-light-zh-CN.jpg" alt="费用柱状图与按计费项拆分的 Token 数 · 浅色" width="100%" /></a></td>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/billing-dark-zh-CN.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/billing-dark-zh-CN.jpg" alt="费用柱状图与按计费项拆分的 Token 数 · 深色" width="100%" /></a></td>
  </tr>
  <tr><td colspan="2" align="center"><strong>实时输出、移动平均值、活跃流与工具排行</strong></td></tr>
  <tr>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/tools-light-zh-CN.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/tools-light-zh-CN.jpg" alt="实时输出、移动平均值、活跃流与工具排行 · 浅色" width="100%" /></a></td>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/tools-dark-zh-CN.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/tools-dark-zh-CN.jpg" alt="实时输出、移动平均值、活跃流与工具排行 · 深色" width="100%" /></a></td>
  </tr>
  <tr><td colspan="2" align="center"><strong>53 周缓存命中率热力图，斜线代表未覆盖日期</strong></td></tr>
  <tr>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/heatmap-light-zh-CN.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/heatmap-light-zh-CN.jpg" alt="53 周缓存命中率热力图，斜线代表未覆盖日期 · 浅色" width="100%" /></a></td>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/heatmap-dark-zh-CN.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/heatmap-dark-zh-CN.jpg" alt="53 周缓存命中率热力图，斜线代表未覆盖日期 · 深色" width="100%" /></a></td>
  </tr>
</table>

</details>

<details><summary><strong>Bot、项目与模型</strong></summary>

<table>
  <tr><th width="50%">浅色 · 白天</th><th width="50%">深色 · 夜晚</th></tr>
  <tr><td colspan="2" align="center"><strong>Bot 行内明细和消耗构成</strong></td></tr>
  <tr>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/bot-detail-light-zh-CN.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/bot-detail-light-zh-CN.jpg" alt="Bot 行内明细和消耗构成 · 浅色" width="100%" /></a></td>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/bot-detail-dark-zh-CN.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/bot-detail-dark-zh-CN.jpg" alt="Bot 行内明细和消耗构成 · 深色" width="100%" /></a></td>
  </tr>
  <tr><td colspan="2" align="center"><strong>Bot 头像网格与实时速度</strong></td></tr>
  <tr>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/grid-light-zh-CN.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/grid-light-zh-CN.jpg" alt="Bot 头像网格与实时速度 · 浅色" width="100%" /></a></td>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/grid-dark-zh-CN.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/grid-dark-zh-CN.jpg" alt="Bot 头像网格与实时速度 · 深色" width="100%" /></a></td>
  </tr>
  <tr><td colspan="2" align="center"><strong>项目列表、工作区路径和项目明细</strong></td></tr>
  <tr>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/project-light-zh-CN.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/project-light-zh-CN.jpg" alt="项目列表、工作区路径和项目明细 · 浅色" width="100%" /></a></td>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/project-dark-zh-CN.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/project-dark-zh-CN.jpg" alt="项目列表、工作区路径和项目明细 · 深色" width="100%" /></a></td>
  </tr>
  <tr><td colspan="2" align="center"><strong>模型搜索结果及导出范围</strong></td></tr>
  <tr>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/models-light-zh-CN.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/models-light-zh-CN.jpg" alt="模型搜索结果及导出范围 · 浅色" width="100%" /></a></td>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/models-dark-zh-CN.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/models-dark-zh-CN.jpg" alt="模型搜索结果及导出范围 · 深色" width="100%" /></a></td>
  </tr>
</table>

</details>

<details><summary><strong>机器监控与异常处理</strong></summary>

<table>
  <tr><th width="50%">浅色 · 白天</th><th width="50%">深色 · 夜晚</th></tr>
  <tr><td colspan="2" align="center"><strong>多机资源卡片、Orca 进程与工作树内存</strong></td></tr>
  <tr>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/machines-light-zh-CN.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/machines-light-zh-CN.jpg" alt="多机资源卡片、Orca 进程与工作树内存 · 浅色" width="100%" /></a></td>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/machines-dark-zh-CN.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/machines-dark-zh-CN.jpg" alt="多机资源卡片、Orca 进程与工作树内存 · 深色" width="100%" /></a></td>
  </tr>
  <tr><td colspan="2" align="center"><strong>异常优先、紧凑列表、展开详情和移除确认</strong></td></tr>
  <tr>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/machine-list-light-zh-CN.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/machine-list-light-zh-CN.jpg" alt="异常优先、紧凑列表、展开详情和移除确认 · 浅色" width="100%" /></a></td>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/machine-list-dark-zh-CN.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/machine-list-dark-zh-CN.jpg" alt="异常优先、紧凑列表、展开详情和移除确认 · 深色" width="100%" /></a></td>
  </tr>
  <tr><td colspan="2" align="center"><strong>局域网连接测试成功</strong></td></tr>
  <tr>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/probe-light-zh-CN.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/probe-light-zh-CN.jpg" alt="局域网连接测试成功 · 浅色" width="100%" /></a></td>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/probe-dark-zh-CN.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/probe-dark-zh-CN.jpg" alt="局域网连接测试成功 · 深色" width="100%" /></a></td>
  </tr>
  <tr><td colspan="2" align="center"><strong>SSH 测试失败与行内反馈</strong></td></tr>
  <tr>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/connection-light-zh-CN.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/connection-light-zh-CN.jpg" alt="SSH 测试失败与行内反馈 · 浅色" width="100%" /></a></td>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/connection-dark-zh-CN.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/connection-dark-zh-CN.jpg" alt="SSH 测试失败与行内反馈 · 深色" width="100%" /></a></td>
  </tr>
  <tr><td colspan="2" align="center"><strong>局域网共享、复制地址和令牌</strong></td></tr>
  <tr>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/lan-light-zh-CN.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/lan-light-zh-CN.jpg" alt="局域网共享、复制地址和令牌 · 浅色" width="100%" /></a></td>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/lan-dark-zh-CN.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/lan-dark-zh-CN.jpg" alt="局域网共享、复制地址和令牌 · 深色" width="100%" /></a></td>
  </tr>
  <tr><td colspan="2" align="center"><strong>远程 Token 看板的数据源提示</strong></td></tr>
  <tr>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/remote-light-zh-CN.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/remote-light-zh-CN.jpg" alt="远程 Token 看板的数据源提示 · 浅色" width="100%" /></a></td>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/remote-dark-zh-CN.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/remote-dark-zh-CN.jpg" alt="远程 Token 看板的数据源提示 · 深色" width="100%" /></a></td>
  </tr>
  <tr><td colspan="2" align="center"><strong>远端断开、重试和返回本机</strong></td></tr>
  <tr>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/offline-light-zh-CN.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/offline-light-zh-CN.jpg" alt="远端断开、重试和返回本机 · 浅色" width="100%" /></a></td>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/offline-dark-zh-CN.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/offline-dark-zh-CN.jpg" alt="远端断开、重试和返回本机 · 深色" width="100%" /></a></td>
  </tr>
</table>

</details>

---

## ✨ 核心功能

### 从一个峰值找到当天的会话

1. 在侧栏的筛选菜单选择机器、引擎和时间。点击 **大屏** 会带上当前选项。之后侧栏和大屏可以分别查看不同的机器或时间段。
2. 选择 **总 Token 消耗**、**预估费用** 或 **缓存命中率**，悬停查看明细。点击 **峰值** 可直接打开该指标峰值当天的会话。点击趋势图上的点、柱子或热力图中的日期，查看该自然日的消耗构成和排行。顶部指标卡保留原来的时间范围。
3. 切换到 **会话**，展开一行查看请求数、工具名和会话 ID。点击 **在 Orca 中打开** 会优先定位仍在运行的本机会话，否则打开关联工作区。只有能定位本地工作区的行才显示这个入口。
4. 点击 **清除日期** 或按 `Esc` 返回。趋势图和热力图也支持方向键选点、回车确认。

### 看懂数字

| 项目 | 统计方式 |
| --- | --- |
| 数据源 | 汇总 Orca 只读数据库、Host API、Codex 和 Claude Code 日志，按会话及来源去重。部分日志只提供整场会话的总量，这类记录按最后活动日归档。 |
| 环比 | 今日对比昨日截至同一时刻的用量，其他有限时间段对比前一个等长时段。全部历史或基数为零时省略涨跌幅。速度比较均速，命中率比较百分点。 |
| 速度 | 实时速度以生成的输出 Token 计量。实线是当前速度，虚线是最近 5 次采样的移动平均。状态栏始终显示本机状态。 |
| 日历 | 热力图独立显示最近 53 周，支持横向滚动。以来源机器的时区划分日期，第一条已知记录之前显示斜线。旧版远端缺少时区时使用查看端时间。 |
| 构成与工具 | 按来源构成依据会话载荷比例估算，计费项显示输入、输出与缓存读写量。工具排行按工具消耗计算占比。会话明细中的工具名来自整场会话，模型为所选日消耗最多的模型。 |
| 预估费用 | 按 [内置价格表](./src/pricing.ts) 计算，未知模型可能使用默认价。缓存节省额为等量普通输入与缓存读取的估算价差，不含缓存写入。人民币显示按 1 USD = 7.2 CNY 固定换算，实际账单以服务商为准。 |

### 侧栏与导出

窄侧栏默认收起构成明细，点击放大镜可搜索、切换表格或网格。按费用、实时速度或最近活跃排序时，侧栏右侧显示对应的值，大屏表格突出当前排序列。按实时速度排序时，未运行的条目标为「空闲」。搜索保留完整列表的占比分母。插件记住机器、时间范围、引擎、排序、图表、布局和展开偏好。

导出按钮按当前页面生成 CSV。Bot、项目、模型和会话导出会应用当前筛选和搜索，包含折叠行，费用采用 USD。机器页导出设备状态和资源指标。会话 CSV 含会话 ID，分享前请检查内容。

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

自 v1.6.1 起，插件显示为 **Pulse Monitor for Orca**，窄侧栏显示简称 **Pulse Monitor**。仓库地址、插件 ID（`DeaglePC.pulse-monitor`）、设置和命令 ID 都保持不变。通过 GitHub 安装的用户可直接使用下方的更新命令。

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
orca plugin install . --json
orca plugin install . --approve <fingerprint> --json
```

安装完成后，在 Orca 右侧边栏打开 **Pulse Monitor for Orca** 面板（或运行 `orca plugin open DeaglePC.pulse-monitor --panel monitor-dashboard`），点击状态栏或面板右上角「大屏」即可打开全宽看板。

---

## 🖥 多机器监控配置

机器页提供卡片和紧凑列表。开启「异常优先」可优先查看离线、数据过期或高负载设备。仅能读取 Orca 进程的机器单独标注，不计入整机资源汇总。保存前可单独测试 SSH 或 LAN 连接。远端掉线时，已加载的历史数据保留，实时速度显示为「—」。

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

**Windows 能连上 Mac，机器页却没有 Mac？** 在 Windows 上运行 `orca environment list`。如果能看到 Mac，请确认已开启 **Probe Remote Machines**，在 **Custom Orca CLI Path** 中指定 Orca 安装目录下的 `resources\bin\orca.exe`，再点「立即探测」。安装目录根部的 `Orca.exe` 用于启动桌面应用。

---

## 🌍 多语言支持

侧栏默认跟随 Orca 的语言和外观。大屏继承打开时的语言，右上角可独立切换深浅主题。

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
| `peerTelemetryPort` | `19680` | 开启局域网探针端点时监听的 TCP 端口。 |

### 预算与异常提醒

前往「设置 → 插件 → Pulse Monitor for Orca」。所有提醒默认关闭。至少启用一项用量或费用上限后，本机看板会显示预算进度。预算汇总本机全部引擎，独立于页面筛选。达到阈值时只提醒，不会停止任务。

| 配置项 | 默认值 | 作用 |
| --- | --- | --- |
| `dailyTokenLimit` / `monthlyTokenLimit` | `0` | 本机自然日和自然月的 Token 上限。 |
| `dailyCostLimitUsd` / `monthlyCostLimitUsd` | `0` | 按整数美元设置日、月预估费用上限，独立于显示币种。 |
| `botSpikePercent` | `0` | 当天 Bot 用量相对昨天全天的增幅。设为 `100` 表示增长一倍，昨日无用量时跳过。 |
| `cpuAlertPercent` / `memoryAlertPercent` | `0` | 监控机器的 CPU、内存占用百分比阈值，仅在有整机指标时生效。 |
| `resourceAlertDurationSec` | `60` | 达到阈值需持续的秒数，短暂峰值不触发提醒。 |
| `machineStatusAlerts` | `false` | 设备离线和恢复时提醒。 |
| `alertCooldownMin` | `30` | 同一设备同类提醒的冷却分钟数。预算和 Bot 增幅在插件本次运行期间每周期提醒一次。 |

### 命令面板

| 命令 ID | 名称 | 说明 |
| --- | --- | --- |
| `pulse-monitor.openWide` | **Pulse Monitor for Orca: Open Wide Dashboard** | 在 Orca 新标签页打开全宽大屏看板（点击状态栏亦可触发）。 |
| `pulse-monitor.refresh` | **Pulse Monitor for Orca: Refresh Telemetry Now** | 立即强制刷新全部 Token 统计与机器状态。 |

---

## 🔒 隐私与权限说明

Pulse Monitor 在本地统计用量和资源指标，不向第三方发送分析数据。

- **本地数据**。插件读取 `orca-profile-index.json`、`orca-codex-usage.json`，以只读方式访问 `profile-state.db` 和 `agent-session-domain.db`，并读取 `~/.codex/sessions/` 和 `~/.claude/projects/` 下的会话日志。头像来自 Bot 工作区或 `~/.orca/bots/*/avatar.*`。开启远程发现后还会读取 `orca-devices.json`。若环境列表命令失败且主机列表未返回服务器，插件从 `orca-environments.json` 中提取 ID 和名称供展示，不使用文件里的配对凭据。
- **系统命令**。插件使用 `orca` 获取诊断信息和发现设备，必要时通过 `sqlite3` 只读查询数据库。根据系统平台，可能调用 `vm_stat`、`sysctl`、`netstat`、`df`、`iostat` 采集资源指标。Linux 还会读取 `/proc/meminfo` 和 `/proc/net/dev`。macOS 上可能使用 `sips` 生成头像临时缩略图，读取后删除。
- **远程监控**。只有开启远程探测后，插件才会调用 `ssh` 或 `wsl` 采集系统指标、查询远程 Orca 环境或连接已配置的 HTTP 节点。接收端和面板只允许 Base64 内嵌的 PNG、JPEG 或 WebP 头像，面板不会加载远端提供的图片网址。
- **全宽大屏**。服务仅监听 `127.0.0.1` 的随机端口，页面、API 和实时事件流均需校验随机会话令牌。
- **局域网共享**。默认关闭。仅在配对窗口内，插件才响应发现请求，返回设备名、端口及本次发现的随机标识。查看端使用自己的 Ed25519 密钥签名请求，需在共享端明确批准才能读取数据。手动连接仍支持原有 128 位 Bearer 令牌，撤销某台设备的配对授权不会使该令牌失效。

局域网接口使用未加密的 HTTP。请只在可信网络共享，并妥善保管令牌。获准访问的查看端可以读取机器指标、Bot、头像、项目路径、模型、所选日期的会话 ID 与工具名称。会话明细不包含消息正文、工具参数或输出。预算和提醒阈值留在本机。

### 权限清单

| 权限 | 用途 |
| --- | --- |
| `workspace:read` | 读取项目与工作区列表，将 Token 消耗与内存诊断映射到具体项目。 |
| `workspace:write` | 支持详情抽屉中「在 Orca 中打开」快速跳转对应工作区。 |
| `agent:read` | 订阅 `agent.status.changed` 事件，实时感知活跃生成流。 |
| `history:read` | 通过 Orca Host API 读取本机会话元数据与 Token 统计。 |
| `storage:own` | 保存远程机器配置、已授权设备的名称和公钥，以及手动连接使用的局域网探针 Token。 |
| `secrets:own` | 通过 Orca 的加密存储保存查看端的配对私钥。 |
| `settings:own` | 读取插件设置（语言、刷新频率、币种、远程探测开关等）。 |
| `notifications:show` | 显示命令结果及用户开启的预算、异常和上下线提醒。 |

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

### 复现截图与界面回归测试

插件运行无需安装 npm 依赖。仅重新生成文档截图时需要 Node.js、Playwright 和 Chromium。脚本使用虚构的 Orca 接口和固定时间，不读取真实会话或连接远程机器。

```bash
npm install --no-save --package-lock=false playwright
npx playwright install chromium
node scripts/gallery.cjs test
node scripts/gallery.cjs
```

脚本会把插件清单中的 4 张截图写入 `assets/screenshots/`，其余 80 张写入 `node_modules/.cache/pulse-monitor/gallery/`。README 从固定的 Git 提交加载这 80 张原图，查看完整图集需要联网。插件运行时不会下载这些图片。

---

## 📄 开源协议

[MIT](./LICENSE) © 2026 [DeaglePC](https://github.com/DeaglePC)
