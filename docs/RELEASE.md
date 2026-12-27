# 升级与发布清单（DSH 插件）

本文记录 `dsh-loop-habits` 适配新版 DSH、验证、提交 Git 并发布 npm 的最短流程。仓库根目录的 `AGENTS.md`（不随 npm 包发布）是同一流程的速查版，七字口令：**版 → 扫 → 改 → 测 → 提 → 发 → 核**。

## 1. 版：确认当前运行版本

1. 调用 `cordis_inspect`：`{ "platform": "host", "provider": "Runtime", "method": "getVersion" }`，取返回的 `version`（例如 `0.4.0-rc.1`）。
2. 读 `DSH_INSTALL_DIR/package.json` 的 `name` 与 `version` 交叉确认：必须是 `@deepseek-ai/dsh`。
3. 兼容性规则见随安装附带的 `dsh-doc` 技能的 `references/dsh-version.md`：`engines.dsh` 一旦存在就单独决定兼容性；下界写成**运行版本原文**（保留 `-rc.1` 等预发布后缀），例如 `^0.4.0-rc.1`。`^0.3.0-rc.2` 不接受 `0.4.x`。

## 2. 扫：只读命中的升级指南

指南位于 `DSH_INSTALL_DIR/docs/upgrade-guide/`：

- 索引：`docs/upgrade-guide/README.md`，`## vX` 一节描述从 vX 到下一个版本需要改什么。
- 从旧版本升到新版本时，逐版本读 `v旧版本` 到 `v新版本` 之前（不含目标版本自身目录）的指南；目标若是未发布的 checkout，额外检查 `v目标版本/`。
- 不要读整套指南。用 `dsh-scan` 按插件实际使用的接口关键词筛选：

```powershell
# 在 DSH Desktop 下：检测到 app.asar 时脚本会自动用 DSH 运行时重启自身
node scripts/dsh-scan.mjs version
node scripts/dsh-scan.mjs guides --from=0.3.0-rc.2 --to=0.4.0-rc.1 `
  webServer slots locale tools.register registerTool client.js dsh.client icon manifest
```

输出每个命中指南的路径与匹配行；只打开真正命中的 `guide.zh.md` / `guide.md` 全文。`--to` 为排他上界；不写 `--from/--to` 扫描全部。`--lang=en` 可切英文，`--limit=8` 控制每个文件最多显示多少行。

源码检查同样可以借助它（也能在普通 npm 安装布局下直接用 `node` 运行）：

```powershell
node scripts/dsh-scan.mjs ls @deepseek-ai/dsh-tools        # 相对路径基于 DSH_INSTALL_DIR，限制 200 项
node scripts/dsh-scan.mjs grep "ToolDefinition" @deepseek-ai/dsh-tools/src/contracts.ts
node scripts/dsh-scan.mjs grep "export function apply" @deepseek-ai/dsh-host-webserver/src
```

- `ls` / `grep` 的路径可以是绝对路径，也可以相对 `DSH_INSTALL_DIR`、`node_modules` 根（如 `@deepseek-ai/dsh-tools/src/...`）或 `@deepseek-ai` 目录（如 `dsh-tools/src/...`）；脚本会依次尝试这些基准。
- `grep` 递归目录时只扫 `.js/.mjs/.cjs/.ts/.tsx/.json/.md/.yml/.yaml`，跳过大于 3 MiB 的文件，默认最多 400 个文件、60 条命中（`--limit=N`）。
- 同一命令在所有环境都可用：源码检出或 npm 安装布局下普通 Node 直接读取；`DSH_INSTALL_DIR` 位于 `app.asar` 内时脚本自动改用 `DSH_NODE_EXECUTABLE`（不依赖 PowerShell 执行策略）。

## 3. 改：最小改动

- [package.json](../package.json)：`engines.dsh` 改为当前运行版本为下界的范围；`version` 升一个 patch（本次示例 `1.0.2 → 1.0.3`）。
- [README.md](../README.md)：「环境要求 / Requirements」同步 DSH 版本与对应 Node 范围说明。
- 只有升级指南命中实际使用面时才改 `index.js` / `client.js` / `engine.js`。纯文档与工具脚本改动不必升版本、不必重新发布 npm。

改完（或顺手）可检查清单：

```powershell
npm run release:check -- --allow-dirty   # 改动未提交时；依赖当前 DSH 环境变量做兼容性校验
```

## 4. 测：测试 + 运行时实测

```powershell
node test/engine.test.mjs   # 与 Kotlin 用例对照的引擎测试（18 个）
node test/host.test.mjs     # 状态、动作、快照与 HTTP 契约（16 个）
```

不要在沙箱里用 `node --test`：父进程创建子进程的管道可能被拒绝（`spawn EPERM`）；直接按上面方式运行测试文件即可。`npm run release:check` 也以 `stdio: inherit` 方式运行这两个文件。

运行时验证（Desktop，插件已以 `link:` 本地目录安装在 profile 中）：

1. 调用 `plugin_manager` 的 `set_bundle`：`target: "dsh-loop-habits"`、`enabled: true`，触发重新组合；返回 `application: "applied"` 仅代表变更生效，还要继续核验。
2. `plugin_manager` 的 `list_plugins` 确认 `include:loop-habits` 为 `fiberPhase: "active"`；`cordis_inspect` 的 Host `Tool.listTools` 应列出 6 个 `habit_*` 工具。
3. 用工具实测：`habit_list` 读取现有数据；`habit_create` 建一个临时习惯（如 `__dsh_selftest__`），依次 `habit_checkin`、`habit_stats`、`habit_update`，最后 `habit_delete`；再 `habit_list` 确认原有习惯不变。需要字节级还原时，先备份 `%DSH_HOME%\loop-habits\state.json`，测完恢复。
4. 浏览器端：Client `Slots.listSubTree` 确认 `sidebar.panellist`（list，注册需 `id`）与 `main`（keyed，注册需 `key`）仍存在；locale 的 `register(ns, lang, dict)`、`bind(ns)`、`getLocale().active` 在当前版本仍可用。CUA 截图若报 `WINDOW_CHANGED`，最多重试 2 次；仍失败就换验证路径（如认证后的 Web 页面）或如实标注“未做可视验证”，不要反复重试。
5. 备注：`Config.listConfigs` 的 `name` 要传包名 `dsh-loop-habits`（不是行 id）；无配置时 `status: "absent"` 是正常状态，不代表插件未加载。

## 5. 提：提交并推送 Git

在 `workspace-write` 沙箱下写 `.git/index.lock` 会被拒绝（`Permission denied` / `EPERM`）。把三条命令放在**一次** `danger-full-access` 调用中：

```powershell
git add package.json README.md AGENTS.md docs/RELEASE.md .gitignore scripts
git commit -m "发布 1.0.3：适配 DSH 0.4.0-rc.1"   # 按实际改动写提交信息
git push origin HEAD
git status --short
```

提交前/后按需运行 `npm run release:check`：默认要求工作区干净，方便在推送后、发布前做最终门禁。

## 6. 发：发布 npm

### 6.1 发布前确认 token

- granular access token 必须在 npm 后台勾选 **Bypass two-factor authentication (2FA)**。只有普通权限的 token 可以 `npm whoami` 成功，但 `npm publish` 会返回 **E403**：`Two-factor authentication or granular access token with bypass 2fa enabled is required to publish packages`。
- 不要把真实 token 写进任何文件或提交；只用环境变量 `NPM_TOKEN`，文件里写 `${NPM_TOKEN}` 占位符。
- 临时文件放在 `node_modules/.cache/` 或 `node_modules/` 下（已被 `.gitignore` 覆盖），不要污染工作区。

```powershell
# 1) 写只含占位符的临时 userconfig（不要写真实 token）
@'
registry=https://registry.npmjs.org/
//registry.npmjs.org/:_authToken=${NPM_TOKEN}
'@ | Set-Content node_modules/.npmrc.publish -Encoding ascii

# 2) 真实 token 只进当前进程的环境变量
$env:NPM_TOKEN = '<新的、已勾选 Bypass 2FA 的 npm token>'

# 3) 先确认身份，再发布；缓存放在已被忽略的 node_modules 下，避免沙箱写 AppData 失败（EPERM）
npm --cache node_modules/.cache/npm --userconfig node_modules/.npmrc.publish whoami
npm --cache node_modules/.cache/npm --userconfig node_modules/.npmrc.publish publish --access public

# 4) 清理
Remove-Item node_modules/.npmrc.publish -Force
Remove-Item Env:NPM_TOKEN
```

`npm publish` 返回 `+ dsh-loop-habits@1.0.3` 后，npm 可能仍在处理（“Your package is being processed and may take a few minutes to become available”）。**不要重复发布**：再次发布会得到 `E409 Cannot publish over previously staged version "1.0.3"`，这恰好说明第一次已被受理。

### 6.2 常见发布错误

| 现象 | 含义 | 处理 |
| --- | --- | --- |
| `E403 ... granular access token with bypass 2fa enabled is required` | token 未开启 Bypass 2FA | 让用户重新生成带 Bypass 2FA 的 token；不要保存旧 token |
| `E409 Cannot publish over previously staged version` | 该版本已被接受、仍在处理 | 等待并轮询 registry，不要重发 |
| `EPERM ... npm-cache\\_cacache\\tmp` | 沙箱不允许写默认 npm 缓存 | 加 `--cache node_modules/.cache/npm` |
| `E404 version not found` / `npm view` 显示旧版本 | 处理中或本地缓存过期 | 用带时间戳的 registry 请求轮询，见第 7 节 |
| `git ... .git/index.lock: Permission denied` | 沙箱禁止写 `.git` | 一次性 `danger-full-access` 重试 `git add/commit/push` |

## 7. 核：发布后校验

用带时间戳的 URL 绕开 CDN/本地缓存，轮询到新版本出现并核对三个值：

```powershell
node -e "const p='dsh-loop-habits', want='1.0.3'; (async()=>{for(let i=0;i<24;i++){const d=await (await fetch('https://registry.npmjs.org/'+p+'?t='+Date.now(),{headers:{'cache-control':'no-cache'}})).json();const v=d.versions?.[want];console.log(new Date().toISOString(),'latest='+d['dist-tags'].latest,'has='+Boolean(v));if(v&&d['dist-tags'].latest===want){console.log('engines.dsh='+v.engines.dsh);console.log('gitHead='+v.gitHead);process.exit(0)}await new Promise(r=>setTimeout(r,15000))}process.exit(2)})()"
```

通过标准：

- `dist-tags.latest` 等于新版本号；
- 新版本的 `engines.dsh` 覆盖当前运行版本（例如 `^0.4.0-rc.1`）；
- `gitHead` 等于 `git rev-parse HEAD`（本次 `1.0.3` 对应 `f37221e`）。

最后 `git status --short` 为空，`node_modules/.cache` 下的临时 userconfig 已删除。

## 8. `npm run release:check` 检查项

| 检查 | 说明 |
| --- | --- |
| `package.json` 基本契约 | `name`、`version` 合法、`engines.dsh` 非空、`type: module` |
| 导出与资源 | `exports` 的 `.`、`./client`、`./locale/*.json`、`./icon` 指向存在的文件；`dsh.bundle.patch` 存在；`dsh.client.platform === 'web'` |
| 运行资源 | `index.js`、`engine.js`、`client.js`、`cordis.patch.yml`、locale、`icon.svg`、`docs/` 预览、`README.md`、`LICENSE` 均存在 |
| 当前 DSH 兼容性 | 读 `DSH_INSTALL_DIR/package.json`（或 `--dsh-version=X.Y.Z`），用内置 SemVer 检查是否满足 `engines.dsh`；无法确定运行版本时给出 `[warn]` 并跳过 |
| 测试 | 依次运行 `test/engine.test.mjs`、`test/host.test.mjs` |
| 工作区 | `git status --porcelain` 必须为空；`--allow-dirty` 可暂时放宽，只给 `[warn]` |
| 打包清单 | 通过 npm CLI 运行 `npm pack --dry-run --json`（缓存写入 `node_modules/.cache/npm`），确认 tarball 含 `LICENSE`、`README.md`、`client.js`、`cordis.patch.yml`、`docs/*`、`engine.js`、`icon.svg`、`index.js`、`locale/*.json`、`package.json` 等运行资源 |

参数：

```powershell
npm run release:check                    # 完整门禁（要求工作区干净）
npm run release:check -- --allow-dirty   # 改动未提交时
node scripts/release-check.mjs --dsh-version=0.4.0-rc.1   # 无 DSH 环境变量时手动指定运行版本
```

脚本只使用 Node 内置模块：子进程输出通过临时文件而非管道捕获（避免 DSH 沙箱下 `spawn EPERM`），临时文件写在 `node_modules/.cache/release-check` 并在每次运行后清理。`scripts/`、`AGENTS.md` 与 `test/` 一样属于开发资产，不在 npm tarball 中；`docs/RELEASE.md` 随 `docs` 发布。
