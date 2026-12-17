<h1 align="center"><img src="desktop/ui/logo.png" width="36" height="36" alt=""> Kyvault</h1>

<p align="center"><strong>macOS 与 Windows 本地密码库和剪贴板安全工具，也是开发者的命令行密钥管理工具。无需注册 Ky 账号。</strong></p>

<p align="center">
  <a href="https://github.com/webkubor/kyvault/actions/workflows/test.yml"><img src="https://github.com/webkubor/kyvault/actions/workflows/test.yml/badge.svg?branch=main" alt="CLI tests"></a>
  <a href="https://github.com/webkubor/kyvault/actions/workflows/desktop.yml"><img src="https://github.com/webkubor/kyvault/actions/workflows/desktop.yml/badge.svg?branch=main" alt="Desktop checks"></a>
  <a href="https://github.com/webkubor/kyvault/releases/latest"><img src="https://img.shields.io/github/v/release/webkubor/kyvault?filter=v*&amp;label=CLI" alt="CLI release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/webkubor/kyvault" alt="MIT license"></a>
</p>

| 选哪个 | 可以做什么 | 下载 |
| --- | --- | --- |
| **Ky 桌面版** | 按平台查密码；剪贴板里复制了密钥会提醒、隐藏并按时清空；私密笔记加密存在本机。 | [Mac 0.6.1 · Apple Silicon（arm64）](https://github.com/webkubor/kyvault/releases/download/desktop-v0.6.1/Ky_0.6.1_aarch64.dmg) |
| **Kyvault 命令行** | 通过别名把 API Key 或 Token 传给子进程，命令里只写别名。 | [CLI 2.8.6 · macOS、Linux、Windows](https://github.com/webkubor/kyvault/releases/tag/v2.8.6) |

[官网](https://webkubor.github.io/kyvault/) · [English](README.en.md)

从桌面版 0.4.0 起，Ky 只管安全：密码、密钥和剪贴板里的敏感值。闪记、网页收藏、想法草稿和复制卡片已移到 Social Hub；以前存的草稿和分享仍在「私密收藏」里，可以查看和删除。

按 ⌘K 打开命令面板，输入页面、操作或主题的名字直接跳转。网页上的 `ky://` 链接会把 Ky 的窗口叫到前面；链接只用来叫出窗口，Ky 不读取其中的路径和参数。

![按 ⌘K 打开的命令面板](docs/assets/desktop/0.3.10/command-palette.png)

<details>
<summary>查看更新窗口和截图保护（演示数据）</summary>

在 Ky 按 ⇧⌘S，确认后 60 秒内可用系统截图。期间录屏和屏幕共享也能看到主窗口，请先隐藏敏感信息。再按一次可恢复保护。

[![查看更新窗口和截图保护（演示数据）](docs/assets/desktop/0.8.2/zh-CN.png)](docs/assets/desktop/0.8.2/zh-CN.png)

[![⇧⌘S](docs/assets/desktop/0.8.2/capture-zh-CN.png)](docs/assets/desktop/0.8.2/capture-zh-CN.png)

</details>

<details>
<summary>查看 0.3.6 应用内更新演示</summary>

[![Ky 0.3.6 显示测试更新的版本号和说明](docs/assets/desktop/0.3.6/update-preview-zh.png)](docs/assets/desktop/0.3.6/update-preview-zh.mp4)

点击截图播放演示：打开新版本提示，阅读更新说明，再取消重启。画面使用测试更新数据。

https://github.com/user-attachments/assets/bf222d0b-031a-44d5-8692-9b95b9b40a6d

</details>

## 在 Mac 上开始

- **查密码**　在「我的密钥」搜平台和用途，例如「支付宝 私钥」。点开凭证就能查看原值。
- **剪贴板密钥提醒**　复制了 API Key、令牌、私钥或 `password=` 配置，剪贴板历史默认隐藏这条，点「存入密钥」就能收进密码库；剪贴板 30 秒没变会自动清空（可在设置里关闭）。
- **私密收藏**　在主窗口点「新建」，写只存在本机的加密笔记，可附原图。

密码库可以同步到自己的 GitHub 或 GitLab 私有仓库。主密钥和私密收藏留在本机。[桌面版使用说明](desktop/README.md)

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
