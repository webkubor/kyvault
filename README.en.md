<h1 align="center"><img src="desktop/ui/logo.png" width="36" height="36" alt=""> Kyvault</h1>

<p align="center"><strong>A local password vault and clipboard guard for Mac, with a secret manager CLI for developers. No Ky account required.</strong></p>

<p align="center">
  <a href="https://github.com/webkubor/kyvault/actions/workflows/test.yml"><img src="https://github.com/webkubor/kyvault/actions/workflows/test.yml/badge.svg?branch=main" alt="CLI tests"></a>
  <a href="https://github.com/webkubor/kyvault/actions/workflows/desktop.yml"><img src="https://github.com/webkubor/kyvault/actions/workflows/desktop.yml/badge.svg?branch=main" alt="Desktop checks"></a>
  <a href="https://github.com/webkubor/kyvault/releases/latest"><img src="https://img.shields.io/github/v/release/webkubor/kyvault?filter=v*&amp;label=CLI" alt="CLI release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/webkubor/kyvault" alt="MIT license"></a>
</p>

| Choose your tool | What you can do | Download |
| --- | --- | --- |
| **Ky for Mac** | Find a password; get warned when you copy a secret, with the entry hidden and the clipboard cleared on time; keep encrypted private notes. | [Mac 0.6.1 · Apple Silicon (arm64)](https://github.com/webkubor/kyvault/releases/download/desktop-v0.6.1/Ky_0.6.1_aarch64.dmg) |
| **Kyvault CLI** | Pass an API key or token to a child process by alias. Your command contains only the alias. | [CLI 2.8.6 · macOS, Linux, Windows](https://github.com/webkubor/kyvault/releases/tag/v2.8.6) |

[Website](https://webkubor.github.io/kyvault/) · [中文](README.md)

From desktop 0.4.0, Ky focuses on security: passwords, keys and sensitive clipboard values. Quick notes, web clipping, idea drafts and share cards moved to Social Hub. Drafts and shares you saved earlier stay in Private collection, where you can read and delete them.

Press ⌘K to open the command palette and jump to a page, action, or theme by name. ky:// links on the web bring the Ky window to the front; the link only shows the window, and Ky never reads its path or parameters.

![Command palette opened with ⌘K](docs/assets/desktop/0.3.10/command-palette.png)

<details>
<summary>Preview the update window and capture controls (demo data)</summary>

Press ⇧⌘S in Ky and confirm to allow capture for 60 seconds. Recordings and screen sharing can also show the main window. Hide sensitive content first. Press the shortcut again to restore protection.

[![Preview the update window and capture controls (demo data)](docs/assets/desktop/0.8.2/en.png)](docs/assets/desktop/0.8.2/en.png)

[![⇧⌘S](docs/assets/desktop/0.8.2/capture-en.png)](docs/assets/desktop/0.8.2/capture-en.png)

</details>

<details>
<summary>Watch the in-app update demo (0.3.6)</summary>

[![Ky 0.3.6 showing release notes for a test update](docs/assets/desktop/0.3.6/update-preview-en.png)](docs/assets/desktop/0.3.6/update-preview-en.mp4)

Play the demo to see how to read the release notes and cancel before restarting. The available update uses test data.

https://github.com/user-attachments/assets/c8fd26bf-28c0-4fac-bd11-6e6d0042f6e2

</details>

## On your Mac

- **Find a credential.** Search by platform or purpose, then open the result to reveal its value.
- **Clipboard secret alerts.** Copy an API key, token, private key or `password=` setting and the history entry stays hidden. Choose “Save to vault” to store it. The clipboard clears if unchanged after 30 seconds (you can turn this off in Settings).
- **Private collection.** Choose “New” in the main window to write an encrypted note that stays on your Mac.

Sync your password vault to a private GitHub or GitLab repository. The master key and private notes stay on your Mac. [Desktop guide](desktop/README.md)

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
