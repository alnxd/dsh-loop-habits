# Loop 习惯 / Loop habits

把 [Loop Habit Tracker](https://github.com/iSoron/uhabits) 的习惯系统搬进 DSH：左侧栏一个圆环图标，面板里管理习惯并打卡；对话里用 6 个 Agent 工具做同样的事。

Loop Habit Tracker habits inside DSH: a sidebar panel for habits and check-ins, plus six agent tools over the same store.

## 环境要求 / Requirements

- DSH `^0.4.0-rc.1`（见 `package.json` 的 `engines.dsh`）。
- Node.js `^24.22.3 || >=26.13.1`（与 DSH 0.4.0-rc.1 自身声明的 Node 范围一致，见 `engines.node`）。

## 安装 / Install

- **插件市场（推荐）**：**插件 → 插件市场**（dsh 自带的发现页是 **插件 → 发现**），搜索 “Loop habits” 安装。dsh 0.2.0 及更早的版本在 **设置 → 插件市场**。
- **命令行**：`dsh plugin --profile web add dsh-loop-habits`，然后重启 dsh。桌面端请用应用内的 **插件 → 添加插件**，命令装进的是 `web` profile。
- **本地目录（开发）**：**插件 → 添加插件 → 本地目录**，选择本目录。

装好后左侧栏出现圆环图标；今天还有习惯没打卡时，图标右上角会亮起红色角标，并不断向外扩散一圈波纹。

## 面板 / Panel

### 习惯列表

- 左侧栏点圆环图标打开「Loop 习惯」。
- 每行是一个习惯：评分圆环、名称、频率与当前连续天数、最近 7 天的打卡格、右侧评分百分比。
- **点某一天的格子**就是那一天打卡；继续点时依次切换 **完成 → 跳过 → 未完成 → 完成**（与 Loop 的切换顺序一致）。今天之前的日子都可以这样补记。
- 点习惯名（或圆环）进入详情。
- 右上角「新建习惯」打开表单：名称、提示语（可选）、频率、颜色。
- 频率可选：每天、每周 3 次、每周 2 次、每周 1 次，或自定义「N 次 / 每 M 天」。
- 已归档的习惯收在列表下方的「已归档」分组里。

### 设置

面板列表底部的「设置」里有两个开关，状态保存在同一份 `state.json` 里：

- **侧栏提醒**：关掉后，左侧栏图标不再显示红色角标（打卡照常记录）。
- **角标动画**：关掉后红色角标静止不动；可在系统开启“减少动效”时自动生效。

### 习惯详情

- **概览**：评分圆环与百分比、近 30 天变化、近一年变化、累计打卡次数、当前连续。
- **评分走势**：最近 91 天的评分折线，带 0% / 50% / 100% 网格。
- **每周打卡**：最近 12 周的打卡次数柱状图。
- **历史日历**：近 26 周、按周排列的格子，每格印着日期数字，颜色按打卡状态区分（右侧标出星期）；点某格可补记，未来日期不可点。
- **最佳连续**：按长度排序的前 5 段连续记录及其起止日期。
- 右上角可以**编辑**、**归档/取消归档**、**删除**（删除会二次确认，并连同打卡记录一起删除）。

## Agent 工具 / Agent tools

对话里也能管理同一批习惯：

| 工具 | 作用 |
| --- | --- |
| `habit_list` | 列出习惯的评分、连续天数、频率、今天是否已打卡 |
| `habit_create` | 新建习惯（名称、提示语、频率、颜色） |
| `habit_checkin` | 给某天打卡，`value` 可为 `yes` / `no` / `skip` / `cycle`；不填 `day` 就是今天 |
| `habit_update` | 改名、改提示语、改频率、改颜色、归档 |
| `habit_delete` | 删除习惯及其全部记录 |
| `habit_stats` | 读取单个习惯的评分、连续、最佳连续、最近 14 天 |

例如说「帮我加一个每天读书的习惯」「今天跑步打勾」「读书的连续天数多少」。工具和面板读写同一份状态：对话里打的卡，面板下一次读取（每 15 秒，以及切回窗口时）就会显示。

## 算法与来源 / Engine and attribution

`engine.js` 把 `uhabits-core`（Kotlin）的规则逐条移植成普通 JavaScript：

- 评分递推：`Score.compute`（`multiplier = 0.5^(√frequency / 13)`，频率为每天重复次数）。
- 打卡语义：`Entry` 的 `NO / YES_AUTO / YES_MANUAL / SKIP / UNKNOWN` 与 `nextToggleValue`。
- 非每日习惯的间隔构造与拼接：`EntryList.buildIntervals`、`snapIntervalsTogether`、`buildEntriesFromInterval`。
- 评分重算：`ScoreList.recompute`（含非每日频率的分子/分母翻倍、SKIP 日不推进评分）。
- 连续记录：`StreakList.recompute` 与 `getBest`。

`test/engine.test.mjs` 的期望值直接取自原项目的 Kotlin 测试（`ScoreTest`、`ScoreListTest`、`EntryListTest`、`StreakListTest`），因此评分、跳过、非每日收敛、间隔拼接和连续天数的行为与 Loop 一致。

Loop Habit Tracker 是 Álinson Santos Xavier 的 GPLv3 项目。本插件的引擎移植自它，因此同样以 **GPL-3.0-or-later** 分发，见 `LICENSE`。

## 数据与隐私 / Data and privacy

状态保存在本机 DSH 数据目录的 `loop-habits/state.json`（`DSH_HOME`，默认 `~/.dsh`）。写入通过插件自己的 HTTP 路由完成：

- `GET /dsh-loop-habits/state`
- `GET /dsh-loop-habits/habit?id=…`
- `POST /dsh-loop-habits/action`

路由只接受本机回环地址的同站请求，拒绝浏览器标记为跨站的请求；状态先写临时文件再改名，读者不会读到半个文件。插件不发起模型请求，也不访问网络。

## 限制 / Limitations

- 只覆盖 Loop 的**是/否**类习惯；数值型习惯（记录里程、页数等）没有实现。
- 没有提醒、通知、桌面小组件，也没有 Tasker 接口。
- 没有 CSV / 数据库导入导出，也不与手机上的 Loop 同步；数据只在这台机器的 DSH 里。
- 频率只支持「N 次 / 每 M 天」，没有 Loop 的按星期几选择或「每周目标」到期日设置。
- 面板靠轮询与窗口聚焦刷新；两个窗口同时打开时，后写入的一方覆盖前一方。
- 卸载插件不会删除 `state.json`，重新安装后会读回。

## 开发 / Development

```bash
node test/engine.test.mjs   # 与 Kotlin 用例对照的引擎测试
node test/host.test.mjs     # 状态、动作、快照与 HTTP 契约
```

`node --test` 的子进程隔离在沙箱里可能被拒绝（`spawn EPERM`），直接运行测试文件即可。

发布与跨版本适配见 [docs/RELEASE.md](docs/RELEASE.md)；仓库根目录的 `AGENTS.md` 记录了给代理的最短流程（口令：版 → 扫 → 改 → 测 → 提 → 发 → 核）。`npm run release:check` 会运行测试、校验 `engines.dsh` 与当前 DSH 版本、要求工作区干净并执行 `npm pack --dry-run`；改动尚未提交时可加 `-- --allow-dirty`。`scripts/` 与 `AGENTS.md` 是开发资产，不随 npm 包发布。
