# AGENTS.md — dsh-loop-habits

这是 DeepSeek Harness（DSH）的插件包：Host 入口在 `index.js` 和 `engine.js`，浏览器端在 `client.js`，没有构建步骤；测试直接运行两个 `test/*.test.mjs` 文件。

## 最短发布路径（七字口令：**版 → 扫 → 改 → 测 → 提 → 发 → 核**）

1. **版**：用 `cordis_inspect` 的 Host `Runtime.getVersion` 取当前运行版本，再用 `DSH_INSTALL_DIR/package.json` 的 `version` 交叉确认。
2. **扫**：只读命中的升级指南。运行：
   `node scripts/dsh-scan.mjs guides --from=<旧版本> --to=<当前版本> webServer slots locale tools.register icon`
   （`--to` 不包含该版本自身的指南目录；也可直接看 `DSH_INSTALL_DIR/docs/upgrade-guide/README.md`。）
3. **改**：更新 `package.json` 的 `engines.dsh`（下界必须精确等于运行版本，保留预发布后缀，如 `^0.4.0-rc.1`）、`version`，以及 `README.md` 的版本说明。接口没有破坏性变更时不要改运行时代码。
4. **测**：运行 `node test/engine.test.mjs` 和 `node test/host.test.mjs`；再在运行中的 DSH 里触发 recompose，确认插件为 `active`、工具与面板可用（写操作测试用临时习惯并删除，需字节级还原时先备份 `%DSH_HOME%\loop-habits\state.json`）。
5. **提**：`git add / commit / push` 在 `workspace-write` 下会因写 `.git/index.lock` 被拒，直接在**一次** `danger-full-access` 调用里完成三条命令。
6. **发**：确认 npm granular token 已勾选 **Bypass 2FA**（否则发布报 E403）。用 `node_modules/.npmrc.publish` 只写 `${NPM_TOKEN}` 占位符，真实 token 只放进程环境变量；执行 `npm --cache node_modules/.cache/npm --userconfig node_modules/.npmrc.publish publish --access public`，发布后删除临时 userconfig 并 `Remove-Item Env:NPM_TOKEN`。
7. **核**：发布返回 `+ pkg@版本` 后 registry 可能仍在处理（约 1–3 分钟），**不要重发**（E409 `previously staged version` 表示已受理）。用带时间戳的 `fetch('https://registry.npmjs.org/<pkg>?t=' + Date.now())` 轮询，直到 `dist-tags.latest` 为新版本，并核对 `engines.dsh` 与 `gitHead == git rev-parse HEAD`。`npm view` 可能命中本地缓存显示旧版本。

发布前自检：`npm run release:check`（测试 + 清单/当前 DSH 兼容性 + Git 干净 + `npm pack --dry-run`；尚未提交时可加 `-- --allow-dirty`）。脚本只在本地开发环境使用，不随 npm 包发布。

## 环境备忘

- Desktop 的 DSH 安装在 `app.asar` 内：`read` 工具可读单个文件；普通 `node`、`grep`、`ls` 不能直接遍历 asar。需要扫描时用 `node scripts/dsh-scan.mjs ...`（检测到 `DSH_INSTALL_DIR` 位于 `.asar` 时会自动通过 `DSH_NODE_EXECUTABLE` + `ELECTRON_RUN_AS_NODE=1` 重启自身），或直接用 `read` 工具。`node scripts/release-check.mjs` 同样会自动向 DSH 运行时查询版本。
- 本文件应作为每个新会话开工的第一个读取对象（在支持 Workspace Instructions 的环境中会自动注入；若未自动加载，请主动读 `AGENTS.md`）。
- 检查插件是否真的加载用 `plugin_manager` 的 `list_plugins`（看 `fiberPhase: active`），不要用 `Config.listConfigs` 的 `status: present/absent` 判断；查配置时 `name` 传包名 `dsh-loop-habits`，不是行 id `loop-habits`。
- 本插件在 Desktop profile 里以 `link:` 本地目录安装；改完清单后在 `plugin_manager` 调用 `set_bundle(target: "dsh-loop-habits", enabled: true)` 触发重新组合。
- 浏览器端验证：先查 Client `Slots.listSubTree` 确认 `sidebar.panellist`、`main` 仍存在；CUA 窗口截图若报 `WINDOW_CHANGED`，最多重试 2 次就换验证路径或如实标注未验证。
- 不要在仓库根目录留临时 `.cjs` / `.npmrc.publish` / `.npm-cache`；临时文件放 `node_modules/.cache/`（已被 gitignore）。

详细步骤、完整命令与排错见 [docs/RELEASE.md](docs/RELEASE.md)。
