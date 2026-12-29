<h1 align="center"><img src="desktop/ui/logo.png" width="36" height="36" alt=""> Ky (Kyvault)</h1>

**A desktop app for macOS and Windows (preview). Manage passwords, clipboard history and private notes locally. No Ky account required.**

[Interactive demo](https://ky.webkubor.online/en/#demo) · [Downloads](https://ky.webkubor.online/en/#install) · [中文](README.md)

[![Ky desktop app in action](docs/assets/tour/ky.gif)](https://ky.webkubor.online/en/#demo)

The Mac demo uses sample data. Select GitHub in the vault to find a credential, or switch between clipboard history, private notes, local Agent permissions and the command palette.

| Platform | Version | Download |
| --- | --- | --- |
| macOS · Apple Silicon | Ky desktop 0.8.3 · not notarized by Apple | [Download DMG](https://github.com/webkubor/kyvault/releases/download/desktop-v0.8.3/Ky_0.8.3_aarch64.dmg) |
| Windows x64 | Ky desktop 0.8.3 · preview without Windows publisher certificate | [Download EXE](https://github.com/webkubor/kyvault/releases/download/desktop-v0.8.3/Ky_0.8.3_windows_x64_preview.exe) · [SHA-256](https://github.com/webkubor/kyvault/releases/download/desktop-v0.8.3/Ky_0.8.3_windows_x64_preview.exe.sha256) |
| macOS / Windows / Linux | Kyvault command line 2.8.6 | [CLI packages](https://github.com/webkubor/kyvault/releases/tag/v2.8.6) |

The Windows preview passed [installation, window responsiveness and uninstall checks](https://github.com/webkubor/kyvault/actions/runs/50105781637) on a GitHub-hosted Windows runner. Mac system permissions and screenshot protection are platform-specific.

Both desktop apps check for updates automatically. After confirmation, Ky verifies the update signature before installing and restarting. Windows may show “Unknown publisher” on first install.

### First launch on macOS

The current Mac installer is not notarized by Apple, so macOS Gatekeeper blocks the first launch after you drag `Ky.app` into **Applications** (do not disable macOS security settings):

- If macOS says **Apple could not verify “Ky” is free of malware**: click **Done**, open **System Settings → Privacy & Security**, scroll to **Security**, click **Open Anyway**, and confirm with your password or Touch ID.
- If macOS says **“Ky” is damaged and can’t be opened** (the current 0.8.3 DMG only has a linker ad-hoc signature, so Privacy & Security will not show **Open Anyway**): after moving `Ky.app` to **Applications**, clear the download quarantine flag for this app only in **Terminal**, then open Ky normally:

```sh
xattr -dr com.apple.quarantine /Applications/Ky.app
```

<p align="center">
  <a href="https://github.com/webkubor/kyvault/actions/workflows/test.yml"><img src="https://github.com/webkubor/kyvault/actions/workflows/test.yml/badge.svg?branch=main" alt="CLI tests"></a>
  <a href="https://github.com/webkubor/kyvault/actions/workflows/desktop.yml"><img src="https://github.com/webkubor/kyvault/actions/workflows/desktop.yml/badge.svg?branch=main" alt="Desktop checks"></a>
  <a href="https://github.com/webkubor/kyvault/releases/latest"><img src="https://img.shields.io/github/v/release/webkubor/kyvault?filter=v*&amp;label=CLI" alt="CLI release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/webkubor/kyvault" alt="MIT license"></a>
</p>

## From the terminal

Download the CLI above, extract it and put `kyvault` on your `PATH`, or run `cargo install kyvault`. On macOS or Linux, paste the entire block to try a sample value in a temporary vault.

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

`OK` confirms the child process received the sample value through the alias. The temporary vault is deleted on exit. Keep real credentials out of shell commands.

Use `kyvault ui` to save your key locally. For example, if you saved it at `secret://openai/api-key`, pass it to a trusted script like this.

```sh
kyvault alias set openai_key secret://openai/api-key
kyvault run --env OPENAI_API_KEY=openai_key -- python app.py
```

See the [CLI guide](docs/cli-guide.en.md) for other installation options, commands and backups, or [configure your agent](docs/agent-guide.md) to use credential aliases.

[Changelog](CHANGELOG.md) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md) · [License](LICENSE)
