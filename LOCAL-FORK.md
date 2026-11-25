# 本地 Fork 维护说明

本仓库是 [BytePioneer-AI/codex-host](https://github.com/BytePioneer-AI/codex-host) 的本地定制版：**只保留 Codex Desktop 相关链路**。

## 定制范围

### 保留

- 启动并监督官方 Codex Desktop（`crates/launcher`、`crates/platform`、`crates/shim`）
- 全部 20 个外部 Harness 接入（`packages/adapters/*`、`harness-*` 系列）
- Desktop 注入 UI（`packages/renderer-extension`）与 Host 协议链路
- desktop-shell 桌面壳：**启动后直接拉起 Codex Desktop，无 onboarding 选择页**
- 委派 CLI（`codexhost delegate/thread/harness/...`）、diff 审查、多轮会话

### 移除

- 独立 Web 版：`apps/web-ui`、`packages/web-server`、`apps/android-shell`、`packages/remote-relay`
- 本地控制台：`packages/console-server`（launcher 的 `console`/`update` 命令一并移除）
- 更新机制：`crates/updater`、`packages/update-manager`、托盘"检查更新"、更新公告、npm 更新 wrapper 分支
- 扫码连接手机（renderer 的 connect-devices / remote-connections / mobile-web 设置页）
- `apps/wiki` 文档站
- Windows 安装器的 updater helper（改为调用已安装的 `codexhost stop`）

## 本地 Git 状态

- 基线 `59af1bc`：原版 0.26.1 源码快照（无上游历史）
- `8b3520a` / `ae5404b` / `3ecf00f`：三轮删减与清理
- `2134c7e`：合并 upstream/main（上游当时新变更仅涉 Web 模块，全部保留删除）
- 已配置 `upstream` remote 与 `http.proxy=127.0.0.1:7890`（仓库级 git config）

### 同步上游

```bash
git fetch upstream && git merge upstream/main
```

冲突原则：

- Web / console / 更新 / 远程访问相关文件（上游修改、本地已删）→ 一律 `git rm` 保留删除
- 保留模块（launcher、host-runtime、adapters、renderer-extension、desktop-shell）→ 正常融合上游变更，注意本地的直启改造：`launch_default` 直接走 `launch_official_desktop`，无 `desktop_route`/surface 选择

## 打包与安装

```bash
HTTPS_PROXY=http://127.0.0.1:7890 npm run release:package -- --target macos-arm64
# 产物：build/release/<version>/macos-arm64/codexhost-<version>-macos-arm64.dmg 与 codexhost.app
cp -R build/release/<version>/macos-arm64/codexhost.app /Applications/codexhost.app   # 安装
```

日常使用：双击 `/Applications/codexhost.app`（或其 `Contents/Helpers/CodexHost.app` 带托盘的桌面壳）直接启动 Codex Desktop。

## 常用命令

```bash
npm run build                 # 全量构建（TS + renderer + Rust）
npm start                     # 重启 Desktop 并运行当前工作树（会打断运行中的会话）
./target/debug/codexhost launch   # 直接启动 Codex Desktop
./target/debug/codexhost stop     # 停止全部 codexhost 服务
./target/debug/codexhost status   # Host 状态
./target/debug/codexhost harness list               # 已注册 harness
./target/debug/codexhost delegate start --harness pi --cwd <dir> --task "..."   # 创建外部 agent 会话
cargo test --locked --package codexhost-launcher    # Rust 测试
npx vitest run --config tests/vitest.config.js      # TS 测试
```

## 已知事项

- 3 个测试失败为**基线已有的环境性失败**（claude-code command、desktop-extensions-page、Homebrew npm flaky），与本地定制无关
- 官方 codex thread 响应慢是所用模型中转侧问题，链路进程健康
- `docs/` 下旧功能文档（standalone-web、multi-remote-peers 等）尚未清理，仅影响文档准确性
- 直启改造后 dev 布局的 `codexhost stop` 依赖 PATH/环境变量解析 Node（`resolve_host_node`），无 Homebrew/npm 环境时可能找不到 Node
