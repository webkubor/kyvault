"""Exercise current-list find against an isolated desktop bridge in Chrome."""
from functools import partial
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from pathlib import Path
from threading import Thread
import unittest

from playwright.sync_api import expect, sync_playwright


class StaticUI(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


class FindTest(unittest.TestCase):
    def test_current_list(self):
        ui = Path(__file__).resolve().parents[1] / "ui"
        with ThreadingHTTPServer(("127.0.0.1", 0), partial(StaticUI, directory=ui)) as server:
            Thread(target=server.serve_forever, daemon=True).start()
            self.addCleanup(server.shutdown)
            with sync_playwright() as pw:
                browser = pw.chromium.launch(channel="chrome")
                page = browser.new_page(viewport={"width": 680, "height": 480})
                page.add_init_script("""
                    window.__TAURI__ = {event:{listen:async () => {}}, core:{invoke:async cmd => {
                      if (cmd === 'snapshot') return {entries:[],secrets:[],monitoring:false};
                      if (cmd === 'workspace_list') {
                        if (window.failList) throw Error('fixture');
                        return [{id:'1',title:'Fixture'}];
                      }
                      if (cmd === 'workspace_read') return {id:'1',title:'Fixture',body:'Example'};
                      if (cmd === 'pending_requests') return [];
                    }}};
                    window.addEventListener('keydown', e => window.handled = e.defaultPrevented);
                """)
                page.goto(f"http://127.0.0.1:{server.server_port}/")
                nav = lambda view: page.locator(f'.nav-item[data-view="{view}"]')
                nav('home').focus()

                def passthrough(key):
                    before = page.evaluate_handle("document.activeElement")
                    page.keyboard.press(key)
                    self.assertFalse(page.evaluate("window.handled"), key)
                    self.assertTrue(page.evaluate("el => document.activeElement === el", before))
                    before.dispose()

                for view in ('home', 'account', 'settings'):
                    nav(view).click()
                    passthrough('Meta+f')
                    passthrough('Control+f')

                page.locator('#language').select_option('en')
                expect(page.locator('html')).to_have_attribute('lang', 'en')
                for view in ('history', 'vault', 'drafts', 'shares', 'feedback', 'private'):
                    nav(view).click()
                    field = page.locator('input[type=search]:visible')
                    field.fill('Old query')
                    for chord in ('Meta+f', 'Control+f'):
                        nav(view).focus()
                        page.keyboard.press(chord)
                        self.assertTrue(page.evaluate("window.handled"))
                        expect(field).to_be_focused()
                        self.assertEqual(field.evaluate("e => [e.selectionStart,e.selectionEnd]"), [0, 9])
                        expect(field).to_have_value('Old query')
                for chord in ('Meta+Shift+f', 'Alt+Control+f', 'Meta+Control+f'):
                    nav('private').focus()
                    passthrough(chord)
                for ime in ({'isComposing': True}, {'keyCode': 229}):
                    nav('private').dispatch_event('keydown', dict(key='f', metaKey=True, **ime))
                    self.assertFalse(page.evaluate('window.handled'))
                    expect(nav('private')).to_be_focused()

                page.keyboard.press('Control+f')
                page.keyboard.type('Fixture')
                page.locator('.wk-row').click()
                passthrough('Meta+f')
                nav('history').click()
                field = page.locator('#search')
                for attr in ('disabled', 'readonly', 'hidden', 'inert'):
                    field.evaluate("(e,attr) => e.setAttribute(attr,'')", attr)
                    passthrough('Control+f')
                    field.evaluate("(e,attr) => e.removeAttribute(attr)", attr)
                nav('vault').click()
                page.locator('#add').click()
                expect(page.locator('dialog[open]')).to_be_visible()
                passthrough('Meta+f')
                page.keyboard.press('Escape')
                page.evaluate("window.failList = true")
                nav('drafts').click()
                expect(page.locator('#workspace input[type=search]')).to_be_disabled()
                passthrough('Control+f')
                nav('vault').click()
                field.fill('Fixture')
                page.locator('#lock').click()
                expect(page.locator('#locked')).to_be_visible()
                expect(field).to_have_value('')
                passthrough('Control+f')
                browser.close()


if __name__ == "__main__":
    unittest.main()
