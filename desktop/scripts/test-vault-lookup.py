"""Password library and lookup panel against a mocked desktop bridge.

Metadata fixtures only: no credential value exists in this test. Set
KY_VAULT_PROOF_DIR to save light/dark screenshots of each surface.
"""
from functools import partial
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from pathlib import Path
from threading import Thread
import os
import unittest

from playwright.sync_api import expect, sync_playwright

FIXTURE = """
const S = (platform, name, kind, account) => ({platform, name, kind, account: account || '', aliases: [],
  reference: 'secret://' + platform + '/' + name});
window.fixtureSecrets = [
  S('alipay', 'login-password', 'Password', 'owner@example.test · 主账号'),
  S('alipay', 'app-private-key', 'Private Key', '开放平台应用'),
  S('github', 'personal-pat', 'Personal Access Token', 'octo@example.test'),
  S('github', 'ci-token', 'Access Token', 'CI 发布用'),
  S('github', 'recovery-codes', 'Recovery Codes', 'octo@example.test'),
  S('google', 'owner-password', '密码', 'owner@example.test'),
  S('google', 'oauth-client-secret', 'Client Secret', 'Studio 登录'),
  S('cloudflare', 'dns-token', 'API Token', 'example.test zone'),
  S('cloudflare', 'account-login', 'Password', 'owner@example.test'),
  S('aws', 'root-login', 'Password', 'ops@example.test'),
  S('tencent-cloud', 'api-key', 'API Key', ''),
  S('wechat', 'login-password', 'Password', '@fixture_wx'),
  S('x', 'dev-access-secret', 'API Secret', '@fixtureDev · OAuth 1.0a'),
  S('xiaohongshu', 'login', 'Password', 'creator@example.test'),
  S('openai', 'api-key', 'API Key', 'owner@example.test'),
  S('anthropic', 'console-key', 'API Key', 'owner@example.test'),
  S('gitlab', 'deploy-token', 'Deploy Token', ''),
  S('feishu', 'bot-webhook', 'Webhook', '团队通知群'),
  S('godaddy', 'login', 'Password', 'owner@example.test'),
  S('stripe', 'live-api-key', 'API Key', ''),
  S('server', 'sg-prod/root-password', 'Server Field', ''),
  S('email', 'mailbox-login', '登录密码', 'owner@example.test'),
  S('creem', 'api-key', 'API Key', ''),
];
window.fixtureRecent = ['secret://alipay/login-password', 'secret://github/personal-pat', 'secret://server/sg-prod/root-password'];
window.calls = [];
window.handlers = {};
window.locked = false;
"""

MAIN_BRIDGE = FIXTURE + """
window.__TAURI__ = {event: {listen: async (name, fn) => { handlers[name] = fn; return () => {}; }}, core: {invoke: async (cmd, args) => {
  calls.push([cmd, args]);
  if (cmd === 'snapshot') return {entries: [], secrets: fixtureSecrets, recent: fixtureRecent, monitoring: false,
    guard_clear: true, locked: false, lang: 'zh-CN', native_reveal: true};
  if (cmd === 'pending_requests' || cmd === 'workspace_list') return [];
  return null;
}}};
"""

LOOKUP_BRIDGE = FIXTURE + """
window.lang = 'zh-CN';
window.__TAURI__ = {event: {listen: async (name, fn) => { handlers[name] = fn; return () => {}; }}, core: {invoke: async (cmd, args) => {
  calls.push([cmd, args]);
  if (cmd === 'lookup_index') return locked ? {locked: true, lang, secrets: [], recent: []}
    : {locked: false, lang, secrets: fixtureSecrets, recent: fixtureRecent};
  if (cmd === 'unlock_app') { locked = false; return null; }
  return null;
}}};
"""


class StaticUI(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


class VaultLookupTest(unittest.TestCase):
    def test_library_and_lookup(self):
        ui = Path(__file__).resolve().parents[1] / "ui"
        proof = os.environ.get("KY_VAULT_PROOF_DIR")
        with ThreadingHTTPServer(("127.0.0.1", 0), partial(StaticUI, directory=ui)) as server:
            Thread(target=server.serve_forever, daemon=True).start()
            self.addCleanup(server.shutdown)
            base = f"http://127.0.0.1:{server.server_port}/"
            with sync_playwright() as pw:
                browser = pw.chromium.launch(channel="chrome")
                for scheme in ("light", "dark"):
                    self.library(browser, base, scheme, proof)
                    self.lookup(browser, base, scheme, proof)
                browser.close()

    def library(self, browser, base, scheme, proof):
        page = browser.new_page(viewport={"width": 1024, "height": 680}, color_scheme=scheme, reduced_motion="reduce")
        page.add_init_script(MAIN_BRIDGE)
        page.goto(base)
        shot = lambda name: proof and page.screenshot(path=str(Path(proof) / f"main-{name}-{scheme}.png"))
        rows = page.locator("#entries")

        # The library is the default view and leads the sidebar; history is demoted.
        expect(page.locator(".nav-item").first).to_have_attribute("data-view", "vault")
        expect(page.locator('.nav-item[data-view="vault"]')).to_have_attribute("aria-current", "page")
        expect(page.locator("#view-title")).to_have_text("密码库")
        alipay = page.locator('.platform-tile[data-platform="alipay"]')
        expect(alipay).to_contain_text("支付宝")
        expect(alipay).to_contain_text("2 项")
        expect(page.locator('.platform-tile[data-platform="aws"] .platform-mark.lettered')).to_have_text("AW")
        expect(page.locator('.platform-tile[data-platform="github"] img')).to_have_count(1)
        expect(rows).to_contain_text("最近使用")
        expect(rows).not_to_contain_text("secret://")
        shot("platforms")

        # A platform lists its items by purpose, kind and account.
        page.locator('.platform-tile[data-platform="github"]').click()
        expect(page.locator(".platform-hero h2")).to_have_text("GitHub")
        expect(page.locator(".cred-row")).to_have_count(3)
        expect(rows).to_contain_text("访问令牌")
        expect(rows).to_contain_text("octo@example.test")
        expect(rows).not_to_contain_text("secret://")
        shot("platform")

        # Copy from the row: no confirmation dialog, Rust does the copy.
        page.locator(".cred-item").first.hover()
        page.locator(".row-copy").first.click()
        expect(page.locator("dialog[open]")).to_have_count(0)
        self.assertIn(["copy_secret", {"reference": "secret://github/personal-pat"}], page.evaluate("calls"))

        # Detail: reference is secondary detail; the value never enters the DOM.
        page.locator(".cred-row").first.click()
        detail = page.locator("#detail")
        expect(detail.locator(".hero-text h2")).to_have_text("GitHub")
        expect(detail.locator(".ref-text code")).to_have_text("secret://github/personal-pat")
        expect(detail.get_by_role("button", name="复制", exact=True)).to_be_visible()
        expect(detail.get_by_role("button", name="显示", exact=True)).to_be_visible()
        shot("detail")
        page.keyboard.press("Escape")
        expect(detail).to_be_hidden()
        page.keyboard.press("Escape")
        expect(page.locator(".platform-grid")).to_be_visible()

        # Search matches Chinese and English platform names, accounts and kinds.
        for query, count in (("支付宝", 2), ("alipay", 2), ("owner@example.test", 7), ("恢复码", 1), ("腾讯云", 1)):
            page.locator("#search").fill(query)
            expect(page.locator(".cred-row")).to_have_count(count)
        page.locator("#search").fill("支付宝")
        shot("search")
        page.locator("#search").fill("nothing-like-this")
        expect(page.locator("#empty")).to_be_visible()
        page.close()

    def lookup(self, browser, base, scheme, proof):
        page = browser.new_page(viewport={"width": 620, "height": 440}, color_scheme=scheme, reduced_motion="reduce")
        page.add_init_script(LOOKUP_BRIDGE)
        page.goto(base + "lookup.html")
        shot = lambda name: proof and page.screenshot(path=str(Path(proof) / f"lookup-{name}-{scheme}.png"))
        query = page.locator("#lk-query")
        expect(query).to_be_focused()
        expect(page.locator(".lk-caption").first).to_have_text("最近使用")
        expect(page.locator(".lk-option").first).to_contain_text("支付宝")
        shot("recent")

        query.fill("支付宝")
        expect(page.locator(".lk-option")).to_have_count(2)
        expect(page.locator(".lk-option").first).to_have_attribute("aria-selected", "true")
        shot("search")
        page.keyboard.press("ArrowDown")
        expect(page.locator(".lk-option").nth(1)).to_have_attribute("aria-selected", "true")
        page.keyboard.press("ArrowUp")
        page.keyboard.press("Meta+Enter")
        self.assertIn(["reveal_in_main", {"reference": "secret://alipay/login-password"}], page.evaluate("calls"))
        query.fill("支付宝")
        page.keyboard.press("Enter")
        self.assertIn(["copy_secret", {"reference": "secret://alipay/login-password"}], page.evaluate("calls"))
        expect(page.locator("#lk-status")).to_contain_text("已复制")
        expect(page.locator("#lk-status")).to_contain_text("30 秒")
        shot("copied")
        page.wait_for_function("calls.some(([cmd]) => cmd === 'close_lookup')")

        # Locked: unlock first, then search works.
        page.evaluate("locked = true; handlers['lookup-open']({payload: null})")
        expect(page.locator("#lk-locked")).to_be_visible()
        expect(page.locator(".lk-option")).to_have_count(0)
        shot("locked")
        page.locator("#lk-unlock").click()
        expect(page.locator("#lk-locked")).to_be_hidden()
        self.assertIn("unlock_app", [c[0] for c in page.evaluate("calls")])
        expect(page.locator(".lk-option").first).to_be_visible()

        # English follows the backend language; Escape closes.
        page.evaluate("lang = 'en'; handlers['lookup-open']({payload: 'github'})")
        expect(query).to_have_value("github")
        expect(page.locator(".lk-option").first).to_contain_text("GitHub")
        expect(page.locator(".lk-caption").first).to_have_text("Matches")
        page.keyboard.press("Escape")
        self.assertGreaterEqual([c[0] for c in page.evaluate("calls")].count("close_lookup"), 2)
        text = page.evaluate("document.body.innerText")
        self.assertNotIn("secret://", text)
        page.close()


if __name__ == "__main__":
    unittest.main()
