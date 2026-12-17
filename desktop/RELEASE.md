# Ky 桌面双端发版

在 Apple Silicon Mac 的干净 main 上运行。命令行工具走独立版本。桌面版每次只发一个 desktop-v 标签，同时提供 macOS arm64 和 Windows x64，不单独覆盖某个安装包。

1. 同步修改 desktop/package.json 和锁文件、Tauri 配置、Cargo.toml 和对应锁文件中的应用版本、界面里的当前版本。把版本提交推到 main，等待 Desktop 检查。不要提前改 updater/latest.json。
2. 在本机环境中设置 VERIFIED_TRIGGER 为审核发布工具的绝对路径、KY_SIGN_KEY_PATH 为 Ky 更新签名私钥文件路径、KY_SIGN_PASSWORD_REF 为本机密钥库里签名口令的引用。不要把口令或私钥写进环境配置或 CI。准备一份面向用户的纯文本更新说明，保存在仓库外。
3. 从仓库根目录运行一次 `python3 desktop/scripts/release.py publish --notes "$NOTES_FILE"`。需要 Python 3.11+、Node、Rust、Kyvault、GitHub CLI、Wrangler 及相应登录状态。
4. 运行 `python3 desktop/scripts/release.py check` 回读正式发布资产和更新清单，并确认官网两端下载地址和 Windows installer 检查结果。

发布命令等待同一提交的构建和测试，从 GitHub 获取 Windows 包并核对摘要，在本机打包 Mac，再分别签名并验证版本、文件名和内容。所有文件先进入同一份草稿。核对草稿资产后公开，再核对线上文件并一次性提交两端清单、双语 README 和官网入口，最后部署官网。首次安装的系统发布者证书独立于应用内更新签名。

如需仅打包验签，使用 prepare。若正式发布成功后同步中断，确认远端版本后用 sync --notes "$NOTES_FILE" 重试。已有未公开草稿时先人工核对草稿、标签及提交，禁止删除标签或覆盖已发布资产。Windows 测试版只在用户确认后安装更新。
