"""Test only synthetic names and import counters. No system permissions needed."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
import os
from playwright.sync_api import sync_playwright, expect

class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass

bridge = """
Object.defineProperty(navigator, 'platform', { value: 'MacIntel' });
window.calls = [];
window.__TAURI__ = {
  event: {listen: async () => () => {}},
  core: { invoke: async (cmd, args) => {
    calls.push([cmd, args]);
    if (cmd === 'snapshot') return {entries: [], secrets: [], recent: [], monitoring: false};
    if (cmd === 'app_permissions') return {
      userAvailable: !window.denied, systemAvailable: true,
      apps: [{id:'com.example.browser',name:'示例浏览器',permissions:[
        ...(!window.done ? [{service:'Microphone',status:'allowed',target:''}] : []),
        {service:'Camera',status:'denied',target:''},
        {service:'AppleEvents',status:'allowed',target:'示例邮件'},
      ]}, {id:'path:123',name:'示例工具',permissions:[{service:'ScreenCapture',status:'unknown',target:''}]}]
    };
    if (cmd === 'reset_app_permission') return window.done = Boolean(window.confirmReset);
    if (cmd === 'privacy_snapshot') return {
      accessibility: true, screen: false, itemsAvailable: true,
      items: [{name: 'Fixture Helper', kind: 'background', enabled: null}]
    };
    if (cmd === 'import_passwords') return { imported: 2, skipped: 1, invalid: 0 };
    if (cmd === 'pending_requests' || cmd === 'workspace_list') return [];
    return null;
  }}
};
"""
ui = Path(__file__).resolve().parents[1] / 'ui'
with ThreadingHTTPServer(('127.0.0.1', 0), partial(Quiet, directory=ui)) as server, sync_playwright() as pw:
    Thread(target=server.serve_forever, daemon=True).start()
    browser = pw.chromium.launch(channel='chrome')
    for scheme, width in [('light', 1024), ('dark', 680)]:
        page = browser.new_page(viewport={'width':width, 'height':680}, color_scheme=scheme)
        page.set_default_timeout(4000)
        errors = []
        page.on('pageerror', lambda err: errors.append(str(err)))
        page.add_init_script(bridge)
        page.goto(f'http://127.0.0.1:{server.server_port}/')
        page.locator('#import-open').click()
        assert not page.evaluate("calls.some(([cmd]) => cmd === 'import_passwords')")
        page.locator('#import-select').click()
        expect(page.locator('#import-summary')).to_contain_text('已导入 2 条')
        page.keyboard.press('Escape')
        page.locator('.nav-item[data-view=privacy]').click()
        results = page.locator('#privacy-results')
        expect(results).to_contain_text('示例浏览器')
        results.locator('summary').first.click()
        expect(results).to_contain_text('示例邮件')
        expect(results).to_contain_text('已拒绝')
        proof = os.getenv('KY_VAULT_PROOF_DIR')
        if proof:
            page.screenshot(path=str(Path(proof) / f'privacy-{scheme}.png'))
        page.locator('#privacy-search').fill('浏览器 录音')
        expect(results.locator('.ky-access-row')).to_have_count(1)
        results.locator('.ky-access-reset').click()
        assert page.evaluate("calls.some(([c,a]) => c==='reset_app_permission' && a.bundle==='com.example.browser' && a.service==='Microphone')")
        expect(results).to_contain_text('麦克风')
        page.evaluate('window.confirmReset = true')
        results.locator('.ky-access-reset').click()
        expect(page.locator('#privacy-notice')).to_contain_text('已重置')
        expect(results).not_to_contain_text('麦克风')
        page.evaluate('window.denied = true')
        page.locator('#privacy-refresh').click()
        expect(results).to_contain_text('完全磁盘访问权限')
        page.locator('#privacy-search').fill('示例工具')
        expect(results).to_contain_text('状态未知')
        expect(results.locator('.ky-access-reset')).to_have_count(0)
        page.locator('[data-mode=controls]').click()
        expect(results).to_contain_text('Ky 已获授权')
        expect(results).to_contain_text('Ky 未获授权')
        page.locator('#privacy-search').fill('录音')
        expect(results.locator('button')).to_have_count(1)
        results.locator('button').click()
        assert page.evaluate("calls.some(([c,a]) => c === 'open_privacy_settings' && a.target === 'microphone')")
        page.locator('[data-mode=startup]').click()
        page.locator('#privacy-search').fill('fixture')
        expect(results).to_contain_text('Fixture Helper')
        page.locator('.nav-item[data-view=vault]').click()
        expect(results).to_be_empty()
        expect(page.locator('#import-open')).to_be_visible()
        assert not errors, errors
        page.close()
    browser.close()
    server.shutdown()
