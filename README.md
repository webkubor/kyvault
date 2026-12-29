<h1 align="center"><img src="desktop/ui/logo.png" width="36" height="36" alt=""> Ky (Kyvault)</h1>

**Ky 是一款桌面 App，支持 macOS 和 Windows（测试版）。密码、剪贴板历史和私密笔记都保存在本机，无需注册 Ky 账号。**

[官网交互演示](https://ky.webkubor.online/#demo) · [下载安装](https://ky.webkubor.online/#install) · [English](README.en.md)

[![Ky 桌面 App 操作动图，选择平台并查找凭据](docs/assets/tour/ky.gif)](https://ky.webkubor.online/#demo)

动图来自 Mac 版，使用模拟数据。点进官网，选「密码库」里的 GitHub 分组查看凭据列表，也可以切到剪贴板历史、私密收藏、本机 Agent 授权和命令面板。

| 平台 | 版本 | 下载 |
| --- | --- | --- |
| macOS · Apple Silicon | Ky 桌面版 0.8.3 · 未经 Apple 公证 | [下载 DMG](https://github.com/webkubor/kyvault/releases/download/desktop-v0.8.3/Ky_0.8.3_aarch64.dmg) |
| Windows x64 | Ky 桌面测试版 0.8.3 · 无 Windows 发布者证书 | [下载 EXE](https://github.com/webkubor/kyvault/releases/download/desktop-v0.8.3/Ky_0.8.3_windows_x64_preview.exe) · [校验值](https://github.com/webkubor/kyvault/releases/download/desktop-v0.8.3/Ky_0.8.3_windows_x64_preview.exe.sha256) |
| macOS / Windows / Linux | Kyvault 命令行版 2.8.6 | [下载命令行工具](https://github.com/webkubor/kyvault/releases/tag/v2.8.6) |

已在 GitHub 托管的 Windows 环境验证[安装、主窗口响应和卸载](https://github.com/webkubor/kyvault/actions/runs/50105781637)。Mac 系统权限管理和截图保护仅适用于 Mac。

Mac 和 Windows 桌面版会自动检查更新。确认安装后，Ky 会验证更新包签名，再安装并重启。Windows 首次安装可能显示“未知发布者”。

### macOS 首次打开说明

当前 Mac 安装包未经 Apple 公证，把 `Ky.app` 拖进「应用程序」后首次打开会被 macOS Gatekeeper 拦住（不需要关闭系统安全设置）：

- 如果提示「Apple 无法验证“Ky”是否包含恶意软件」：先点「完成」，再打开「系统设置 → 隐私与安全性」，滚到「安全性」区域点「仍要打开」，按提示输入密码或验证触控 ID 即可。
- 如果提示「“Ky”已损坏，无法打开」（当前 0.8.3 安装包仅含链接器临时签名，系统不会在隐私与安全性里提供「仍要打开」）：确认 `Ky.app` 已拖进「应用程序」后，在「终端」只针对这个应用移除下载隔离标记，再正常打开：

```sh
xattr -dr com.apple.quarantine /Applications/Ky.app
```

<p align="center">
  <a href="https://github.com/webkubor/kyvault/actions/workflows/test.yml"><img src="https://github.com/webkubor/kyvault/actions/workflows/test.yml/badge.svg?branch=main" alt="CLI tests"></a>
  <a href="https://github.com/webkubor/kyvault/actions/workflows/desktop.yml"><img src="https://github.com/webkubor/kyvault/actions/workflows/desktop.yml/badge.svg?branch=main" alt="Desktop checks"></a>
  <a href="https://github.com/webkubor/kyvault/releases/latest"><img src="https://img.shields.io/github/v/release/webkubor/kyvault?filter=v*&amp;label=CLI" alt="CLI release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/webkubor/kyvault" alt="MIT license"></a>
</p>

## 在终端使用

从上表下载命令行版，解压后把 `kyvault` 放到 `PATH` 中，或运行 `cargo install kyvault`。在 macOS 或 Linux 上复制下面整段，用临时库和示例值试一次。

```sh
(
  set -e
  demo_dir=$(mktemp -d)
  trap 'rm -rf "$demo_dir"' EXIT
  unset KYVAULT_BACKEND
  export KYVAULT_STORE_DIR="$demo_dir" KYVAULT_NO_TELEMETRY=1
  kyvault init
  kyvault key set example demo sample-value
  kyvault alias set demo_key secret://example/demo
  kyvault run --env DEMO_KEY=demo_key -- sh -c 'test "$DEMO_KEY" = sample-value && echo OK'
)
```

看到 `OK` 就说明子进程通过别名拿到了示例值。退出后临时库会自动删除。请勿把真实密钥写进命令行。

用 `kyvault ui` 在本机保存自己的密钥后，就可以把它传给信任的脚本。以 `secret://openai/api-key` 为例。

```sh
kyvault alias set openai_key secret://openai/api-key
kyvault run --env OPENAI_API_KEY=openai_key -- python app.py
```

其他安装方式、命令示例和备份步骤见 [CLI 使用手册](docs/cli-guide.md)。要让 Codex 或 Claude Code 使用密钥别名，见 [Agent 配置](docs/agent-guide.md)。

[更新日志](CHANGELOG.md) · [安全说明](SECURITY.md) · [参与贡献](CONTRIBUTING.md) · [许可证](LICENSE)
