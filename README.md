<div align="center">

<img src="./assets/banner.svg" alt="Pulse Monitor for Orca" width="100%" />

# Pulse Monitor for Orca

**Trace a spike in token usage to the sessions behind it. Track live output speed (`tok/s`), estimated costs, budgets and machine health in [Orca](https://orca.dev).**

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

Explore 21 views in light and dark themes. These screenshots use the real panel with fictional machines, bots and sessions. Expand a group and select any image to see it at full size.

<table>
  <tr><th width="50%">Light</th><th width="50%">Dark</th></tr>
  <tr><td colspan="2" align="center"><strong>Wide dashboard with period comparisons, trends and token share</strong></td></tr>
  <tr>
    <td width="50%" valign="top"><a href="./assets/screenshots/dashboard-light-en.jpg"><img src="./assets/screenshots/dashboard-light-en.jpg" alt="Wide dashboard with period comparisons, trends and token share · light" width="100%" /></a></td>
    <td width="50%" valign="top"><a href="./assets/screenshots/dashboard-dark-en.jpg"><img src="./assets/screenshots/dashboard-dark-en.jpg" alt="Wide dashboard with period comparisons, trends and token share · dark" width="100%" /></a></td>
  </tr>
  <tr><td colspan="2" align="center"><strong>Compact sidebar sorted by cost with token counts below each amount</strong></td></tr>
  <tr>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/sidebar-light-en.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/sidebar-light-en.jpg" alt="Compact sidebar sorted by cost with token counts below each amount · light" width="100%" /></a></td>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/sidebar-dark-en.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/sidebar-dark-en.jpg" alt="Compact sidebar sorted by cost with token counts below each amount · dark" width="100%" /></a></td>
  </tr>
</table>

<details><summary><strong>Filters, metric details and budgets</strong></summary>

<table>
  <tr><th width="50%">Light</th><th width="50%">Dark</th></tr>
  <tr><td colspan="2" align="center"><strong>Machine, agent and range filters with expanded breakdown and list controls</strong></td></tr>
  <tr>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/filters-light-en.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/filters-light-en.jpg" alt="Machine, agent and range filters with expanded breakdown and list controls · light" width="100%" /></a></td>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/filters-dark-en.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/filters-dark-en.jpg" alt="Machine, agent and range filters with expanded breakdown and list controls · dark" width="100%" /></a></td>
  </tr>
  <tr><td colspan="2" align="center"><strong>Input, output, cache reads and writes, comparisons and estimated savings</strong></td></tr>
  <tr>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/metrics-light-en.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/metrics-light-en.jpg" alt="Input, output, cache reads and writes, comparisons and estimated savings · light" width="100%" /></a></td>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/metrics-dark-en.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/metrics-dark-en.jpg" alt="Input, output, cache reads and writes, comparisons and estimated savings · dark" width="100%" /></a></td>
  </tr>
  <tr><td colspan="2" align="center"><strong>Daily and monthly budgets, including warning and over-limit states</strong></td></tr>
  <tr>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/budget-light-en.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/budget-light-en.jpg" alt="Daily and monthly budgets, including warning and over-limit states · light" width="100%" /></a></td>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/budget-dark-en.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/budget-dark-en.jpg" alt="Daily and monthly budgets, including warning and over-limit states · dark" width="100%" /></a></td>
  </tr>
</table>

</details>

<details><summary><strong>Charts and spike investigation</strong></summary>

<table>
  <tr><th width="50%">Light</th><th width="50%">Dark</th></tr>
  <tr><td colspan="2" align="center"><strong>Trend tooltip with usage, speed and cost at a peak</strong></td></tr>
  <tr>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/tooltip-light-en.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/tooltip-light-en.jpg" alt="Trend tooltip with usage, speed and cost at a peak · light" width="100%" /></a></td>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/tooltip-dark-en.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/tooltip-dark-en.jpg" alt="Trend tooltip with usage, speed and cost at a peak · dark" width="100%" /></a></td>
  </tr>
  <tr><td colspan="2" align="center"><strong>Selected day with session details, tools, ID copying and workspace navigation</strong></td></tr>
  <tr>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/sessions-light-en.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/sessions-light-en.jpg" alt="Selected day with session details, tools, ID copying and workspace navigation · light" width="100%" /></a></td>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/sessions-dark-en.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/sessions-dark-en.jpg" alt="Selected day with session details, tools, ID copying and workspace navigation · dark" width="100%" /></a></td>
  </tr>
  <tr><td colspan="2" align="center"><strong>Cost bars with token counts by billing category</strong></td></tr>
  <tr>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/billing-light-en.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/billing-light-en.jpg" alt="Cost bars with token counts by billing category · light" width="100%" /></a></td>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/billing-dark-en.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/billing-dark-en.jpg" alt="Cost bars with token counts by billing category · dark" width="100%" /></a></td>
  </tr>
  <tr><td colspan="2" align="center"><strong>Live rate, moving average, active streams and top tools</strong></td></tr>
  <tr>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/tools-light-en.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/tools-light-en.jpg" alt="Live rate, moving average, active streams and top tools · light" width="100%" /></a></td>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/tools-dark-en.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/tools-dark-en.jpg" alt="Live rate, moving average, active streams and top tools · dark" width="100%" /></a></td>
  </tr>
  <tr><td colspan="2" align="center"><strong>53-week cache hit heatmap with hatching for dates outside known coverage</strong></td></tr>
  <tr>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/heatmap-light-en.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/heatmap-light-en.jpg" alt="53-week cache hit heatmap with hatching for dates outside known coverage · light" width="100%" /></a></td>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/heatmap-dark-en.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/heatmap-dark-en.jpg" alt="53-week cache hit heatmap with hatching for dates outside known coverage · dark" width="100%" /></a></td>
  </tr>
</table>

</details>

<details><summary><strong>Bots, projects and models</strong></summary>

<table>
  <tr><th width="50%">Light</th><th width="50%">Dark</th></tr>
  <tr><td colspan="2" align="center"><strong>Expanded bot metrics and its estimated token mix</strong></td></tr>
  <tr>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/bot-detail-light-en.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/bot-detail-light-en.jpg" alt="Expanded bot metrics and its estimated token mix · light" width="100%" /></a></td>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/bot-detail-dark-en.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/bot-detail-dark-en.jpg" alt="Expanded bot metrics and its estimated token mix · dark" width="100%" /></a></td>
  </tr>
  <tr><td colspan="2" align="center"><strong>Bot grid with live speeds</strong></td></tr>
  <tr>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/grid-light-en.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/grid-light-en.jpg" alt="Bot grid with live speeds · light" width="100%" /></a></td>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/grid-dark-en.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/grid-dark-en.jpg" alt="Bot grid with live speeds · dark" width="100%" /></a></td>
  </tr>
  <tr><td colspan="2" align="center"><strong>Project rankings, workspace path and detail drawer</strong></td></tr>
  <tr>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/project-light-en.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/project-light-en.jpg" alt="Project rankings, workspace path and detail drawer · light" width="100%" /></a></td>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/project-dark-en.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/project-dark-en.jpg" alt="Project rankings, workspace path and detail drawer · dark" width="100%" /></a></td>
  </tr>
  <tr><td colspan="2" align="center"><strong>Model search results with the CSV row count</strong></td></tr>
  <tr>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/models-light-en.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/models-light-en.jpg" alt="Model search results with the CSV row count · light" width="100%" /></a></td>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/models-dark-en.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/models-dark-en.jpg" alt="Model search results with the CSV row count · dark" width="100%" /></a></td>
  </tr>
</table>

</details>

<details><summary><strong>Machine monitoring and recovery</strong></summary>

<table>
  <tr><th width="50%">Light</th><th width="50%">Dark</th></tr>
  <tr><td colspan="2" align="center"><strong>Machine cards with resource charts, Orca processes and worktree memory</strong></td></tr>
  <tr>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/machines-light-en.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/machines-light-en.jpg" alt="Machine cards with resource charts, Orca processes and worktree memory · light" width="100%" /></a></td>
    <td width="50%" valign="top"><a href="./assets/screenshots/machines-dark-en.jpg"><img src="./assets/screenshots/machines-dark-en.jpg" alt="Machine cards with resource charts, Orca processes and worktree memory · dark" width="100%" /></a></td>
  </tr>
  <tr><td colspan="2" align="center"><strong>Issue-first list, expanded metrics and removal confirmation</strong></td></tr>
  <tr>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/machine-list-light-en.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/machine-list-light-en.jpg" alt="Issue-first list, expanded metrics and removal confirmation · light" width="100%" /></a></td>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/machine-list-dark-en.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/machine-list-dark-en.jpg" alt="Issue-first list, expanded metrics and removal confirmation · dark" width="100%" /></a></td>
  </tr>
  <tr><td colspan="2" align="center"><strong>Successful LAN connection test</strong></td></tr>
  <tr>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/probe-light-en.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/probe-light-en.jpg" alt="Successful LAN connection test · light" width="100%" /></a></td>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/probe-dark-en.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/probe-dark-en.jpg" alt="Successful LAN connection test · dark" width="100%" /></a></td>
  </tr>
  <tr><td colspan="2" align="center"><strong>SSH connection error beside the form</strong></td></tr>
  <tr>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/connection-light-en.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/connection-light-en.jpg" alt="SSH connection error beside the form · light" width="100%" /></a></td>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/connection-dark-en.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/connection-dark-en.jpg" alt="SSH connection error beside the form · dark" width="100%" /></a></td>
  </tr>
  <tr><td colspan="2" align="center"><strong>LAN sharing controls for copying the endpoint and token</strong></td></tr>
  <tr>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/lan-light-en.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/lan-light-en.jpg" alt="LAN sharing controls for copying the endpoint and token · light" width="100%" /></a></td>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/lan-dark-en.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/lan-dark-en.jpg" alt="LAN sharing controls for copying the endpoint and token · dark" width="100%" /></a></td>
  </tr>
  <tr><td colspan="2" align="center"><strong>Remote dashboard source indicator</strong></td></tr>
  <tr>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/remote-light-en.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/remote-light-en.jpg" alt="Remote dashboard source indicator · light" width="100%" /></a></td>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/remote-dark-en.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/remote-dark-en.jpg" alt="Remote dashboard source indicator · dark" width="100%" /></a></td>
  </tr>
  <tr><td colspan="2" align="center"><strong>Disconnected peer with retry and local fallback controls</strong></td></tr>
  <tr>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/offline-light-en.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/offline-light-en.jpg" alt="Disconnected peer with retry and local fallback controls · light" width="100%" /></a></td>
    <td width="50%" valign="top"><a href="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/offline-dark-en.jpg"><img src="https://raw.githubusercontent.com/DeaglePC/orca-monitor/e5e68691f3030a2231825158cf9c95a8db2a9de6/assets/screenshots/offline-dark-en.jpg" alt="Disconnected peer with retry and local fallback controls · dark" width="100%" /></a></td>
  </tr>
</table>

</details>

---

## ✨ Features

### Trace a spike to a session

1. Choose a machine, agent and time range in the sidebar. **Wide** opens the same selection in a tab. The two views can then track different filters independently.
2. Choose **Total Tokens**, **Est. Cost** or **Cache Hit Rate** and hover for details. Select **Peak** to open sessions on the busiest day for that metric. Select any trend point, bar or heatmap day to see its breakdown and rankings. The top metrics retain the original range.
3. Open **Sessions** and expand a row to see request counts, tool names and the session ID. **Open in Orca** focuses a matching live local terminal when possible, otherwise it opens the associated workspace. The button only appears for a known local workspace.
4. Use **Clear date** or `Esc` to return. Keyboard users can navigate charts with the arrow keys and confirm with Enter.

### Reading the numbers

| Metric | How it works |
| --- | --- |
| Usage | The collector combines read-only Orca databases and Host API data with Codex and Claude Code logs, deduplicating records by source and session. For logs that supply only a session total, usage belongs to the last active day. |
| Comparisons | Today compares with yesterday up to the same local time. Other finite ranges compare with the preceding interval of equal length. All-time and zero baselines omit the change. Speed compares averages and cache hit rate uses percentage points. |
| Live speed | Output tokens per second. The solid line shows current throughput and the dashed line averages the last five samples. Orca’s status bar always reports the local machine. |
| Calendar | The heatmap covers 53 weeks independently of the overview range. Scroll horizontally on small screens. Dates use the source machine’s time zone, falling back to the viewer’s zone for older peers. Hatching marks days before known coverage. |
| Attribution | Source shares are estimates based on session payloads. Billing groups input, output and cache reads and writes. Tool percentages use tool tokens as the denominator. Session rows show tools used across the session and the highest-usage model for the selected day. |
| Cost | Estimates use the [built-in rate card](./src/pricing.ts) with a fallback for unknown models. Cache savings compare the price of reading cached tokens with equivalent fresh input, excluding writes. CNY display uses a fixed 7.2 CNY per USD. Check your provider’s invoice for actual charges. |

### Sidebar and export

In a narrow panel, expand **Token Share** for details or use the search icon to find rows and switch layouts. The right column follows cost, speed or recency sorting. The wide table highlights the sorted column. Live speed sorting marks inactive rows as idle. Search preserves shares of the full ranking. The dashboard remembers the machine, range, agent, sort, charts, layout and expansion preferences.

CSV export follows the current page. Bot, project, model and session exports include matching rows even when collapsed, respect search and filters, and report costs in USD. The Machines view exports device health and resource readings. Review session IDs before sharing a session CSV.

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

Since v1.6.1 the display name is **Pulse Monitor for Orca**. The compact sidebar shows **Pulse Monitor**. The repository, plugin ID (`DeaglePC.pulse-monitor`), settings and command IDs are unchanged. If you installed from GitHub, use the update command below.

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
orca plugin install . --json
orca plugin install . --approve <fingerprint> --json
```

Once installed, open the **Pulse Monitor for Orca** panel from Orca's right sidebar (or run `orca plugin open DeaglePC.pulse-monitor --panel monitor-dashboard`), or click the live metric in the status bar to launch the full-width Wide Dashboard tab.

---

## 🖥 Multi-Machine Monitoring

Choose cards or a compact list. **Issues first** prioritizes devices that need attention. Process-only readings are labeled separately and excluded from whole-host resource totals. Test SSH or LAN before saving. If a peer disconnects, the dashboard keeps the loaded history and clears its live speed.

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

**Windows connects to a Mac but the Mac is missing from Machines?** Run `orca environment list` on Windows. If the Mac is listed, check **Probe Remote Machines**, set **Custom Orca CLI Path** to `resources\bin\orca.exe` inside the Orca installation folder, then click **Probe Now**. The top-level `Orca.exe` launches the desktop app.

---

## 🌍 Languages

The sidebar follows Orca’s locale and appearance. The wide tab inherits the language when opened and has its own theme switch.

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
| `peerTelemetryPort` | `19680` | TCP port used when `enablePeerTelemetryServer` is enabled. |

### Budgets and alerts

Open **Settings → Plugins → Pulse Monitor for Orca**. All alerts start disabled. Set a token or cost limit to show budget progress on the local dashboard. These totals include all local agents regardless of the current filters. Reaching a limit sends a notification and leaves running work untouched.

| Key | Default | Behavior |
| --- | --- | --- |
| `dailyTokenLimit` / `monthlyTokenLimit` | `0` | Token limits per local calendar day and month. |
| `dailyCostLimitUsd` / `monthlyCostLimitUsd` | `0` | Daily and monthly estimated cost limits in whole USD, independent of the display currency. |
| `botSpikePercent` | `0` | Growth in a bot’s tokens today over all of yesterday. Use `100` for a doubling. Bots without yesterday’s usage are skipped. |
| `cpuAlertPercent` / `memoryAlertPercent` | `0` | CPU and memory thresholds for monitored hosts with full metrics. |
| `resourceAlertDurationSec` | `60` | Seconds a resource must stay at or above the threshold. |
| `machineStatusAlerts` | `false` | Notice when a machine goes offline or comes back. |
| `alertCooldownMin` | `30` | Minutes between alerts of the same type per machine. Budget and bot growth alerts fire once per period during a plugin run. |

### Commands

| Command ID | Title | Description |
| --- | --- | --- |
| `pulse-monitor.openWide` | **Pulse Monitor for Orca: Open Wide Dashboard** | Launches the full-width dashboard in an Orca tab (also triggered by clicking the status bar item). |
| `pulse-monitor.refresh` | **Pulse Monitor for Orca: Refresh Telemetry Now** | Forces an immediate refresh of all token logs, SQLite caches, and machine probes. |

---

## 🔒 Privacy & Permissions

Pulse Monitor collects usage and resource metrics locally. It does not send analytics to third parties.

- **Local data.** The worker reads `orca-profile-index.json`, `orca-codex-usage.json`, and the read-only SQLite databases `profile-state.db` and `agent-session-domain.db`. It reads local session logs under `~/.codex/sessions/` and `~/.claude/projects/`. It looks for `avatar.*` in bot workspaces and `~/.orca/bots/*/`. With remote discovery enabled it also reads `orca-devices.json`. If the environment command fails and the host list supplies no servers, it extracts only IDs and names from `orca-environments.json` for display. It never uses the pairing credentials in that file.
- **System commands.** Depending on the platform, the worker may run `orca` for diagnostics and discovery, `sqlite3` as a read-only fallback, and `vm_stat`, `sysctl`, `netstat`, `df` and `iostat` for resource metrics. Linux also uses `/proc/meminfo` and `/proc/net/dev`. On macOS, `sips` may create a temporary avatar thumbnail that the worker removes after reading.
- **Remote monitoring.** Only after opt-in can the worker run `ssh` or `wsl` for system metrics, query remote Orca environments, or contact configured HTTP peers. The peer client and panel accept only inline Base64 PNG, JPEG and WebP avatars. The panel never loads a peer-supplied image URL.
- **Wide dashboard.** The server listens on a random port at `127.0.0.1`. The page, API and live event stream require a random session token.
- **LAN sharing.** Sharing is off by default. The host answers discovery requests only during pairing, returning its name, port and the search nonce. Viewers sign requests with their own Ed25519 keys and need explicit approval on the host to read data. Manual connections still accept the original 128-bit Bearer token. Revoking a viewer does not invalidate that token.

The LAN endpoint uses unencrypted HTTP. Share it only on a trusted network and keep its token private. An authorized viewer can read machine metrics, bots, avatars, project paths, models, session IDs and tool names for a selected day. Session details exclude message text, tool arguments and results. Budgets and alert thresholds stay local.

### Requested Capabilities

| Capability | Purpose |
| --- | --- |
| `workspace:read` | Map token sessions and memory diagnostics to Orca projects and worktrees. |
| `workspace:write` | Support the **Open in Orca** button inside bot/project detail drawers. |
| `agent:read` | Receive live `agent.status.changed` events for instant active-stream updates. |
| `history:read` | Read local agent session metadata and token counts from Orca Host API. |
| `storage:own` | Persist probe settings, approved viewer names and public keys, and the manual LAN token. |
| `secrets:own` | Keep the viewer's private signing key in Orca's encrypted store. |
| `settings:own` | Read plugin settings (language, polling interval, currency, remote probe options). |
| `notifications:show` | Display command feedback and enabled budget, resource and device alerts. |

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

### Reproducing screenshots and UI checks

The plugin has no npm runtime dependencies. The optional gallery uses Node.js, Playwright and Chromium with a synthetic Orca bridge and a fixed clock. It does not read real sessions or contact remote machines.

```bash
npm install --no-save --package-lock=false playwright
npx playwright install chromium
node scripts/gallery.cjs test
node scripts/gallery.cjs
```

The four screenshots in the plugin manifest are written to `assets/screenshots/`. The remaining 80 go to `node_modules/.cache/pulse-monitor/gallery/`. The README links to those images at a fixed Git revision, so viewing the full gallery requires a connection. The plugin itself never fetches them.

---

## 📄 License

[MIT](./LICENSE) © 2026 [DeaglePC](https://github.com/DeaglePC)
