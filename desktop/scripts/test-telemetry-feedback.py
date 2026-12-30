from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from playwright.sync_api import expect, sync_playwright


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


srv = ThreadingHTTPServer(
    ("127.0.0.1", 0),
    partial(Quiet, directory=Path(__file__).resolve().parents[1] / "ui"),
)
Thread(target=srv.serve_forever, daemon=True).start()

try:
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", headless=True)
        for lang in ("zh-CN", "en"):
            page = browser.new_page(viewport={"width": 1024, "height": 720})
            errors = []
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.add_init_script(
                """
                window.calls = [];
                window.telemetryEnabled = true;
                window.failFeedback = true;
                window.__TAURI__ = {
                  event: { listen: async () => () => {} },
                  core: {
                    invoke: async (cmd, args) => {
                      window.calls.push({ cmd, args });
                      if (cmd === 'snapshot') {
                        return {
                          entries: [],
                          secrets: [],
                          recent: [],
                          monitoring: true,
                          guard_clear: true,
                          telemetry: window.telemetryEnabled,
                          locked: false,
                          lang: localStorage.getItem('ky.lang') || 'zh-CN',
                        };
                      }
                      if (cmd === 'set_telemetry') {
                        window.telemetryEnabled = Boolean(args.enabled);
                        return window.telemetryEnabled;
                      }
                      if (cmd === 'submit_product_feedback') {
                        if (window.failFeedback) throw 'network offline';
                        return { item: { seq: 409 }, receipt_token: 'tok_fixture' };
                      }
                      if (cmd === 'check_update') return null;
                      if (cmd === 'workspace_list' || cmd === 'pending_requests') return [];
                      return null;
                    },
                  },
                };
                """
            )
            page.add_init_script(f"localStorage.setItem('ky.lang', {lang!r})")
            page.goto(f"http://127.0.0.1:{srv.server_port}")
            page.locator('.nav-item[data-view="settings"]').click()

            # 1. Telemetry toggle visible, checked, and toggles cleanly.
            toggle = page.locator("#telemetry")
            expect(toggle).to_be_visible()
            expect(toggle).to_be_checked()
            settings_text = page.locator("#settings").inner_text()
            assert "CS" not in settings_text, f"internal CS wording leaked: {settings_text}"
            if lang == "zh-CN":
                assert "统计使用次数和匿名活跃设备数" in settings_text
                assert "不上传设备编号" in settings_text
            else:
                assert "anonymous active devices" in settings_text
                assert "no device IDs" in settings_text

            toggle.click()
            expect(toggle).not_to_be_checked()
            assert page.evaluate(
                "window.calls.some(c => c.cmd === 'set_telemetry' && c.args.enabled === false)"
            )

            # 2. Feedback dialog: failure keeps user input; success shows #seq and resets form.
            page.locator("#open-product-feedback").click()
            dialog = page.locator("#product-feedback-dialog")
            expect(dialog).to_be_visible()
            assert "CS" not in dialog.inner_text()

            page.locator("#pf-kind").select_option("bug")
            page.locator("#pf-title").fill("[probe] Fixture title")
            page.locator("#pf-body").fill("Detailed fixture body text")
            page.locator("#pf-contact").fill("tester@example.test")
            page.locator("#pf-submit").click()

            status = page.locator("#pf-status")
            expect(status).to_be_visible()
            expect(status).to_contain_text("network offline")
            # Failure must NOT clear user input.
            expect(page.locator("#pf-title")).to_have_value("[probe] Fixture title")
            expect(page.locator("#pf-body")).to_have_value("Detailed fixture body text")
            expect(page.locator("#pf-contact")).to_have_value("tester@example.test")

            # Retry with success -> shows ticket #409 and clears inputs.
            page.evaluate("window.failFeedback = false")
            page.locator("#pf-submit").click()
            expect(status).to_contain_text("#409")
            expect(page.locator("#pf-title")).to_have_value("")
            expect(page.locator("#pf-body")).to_have_value("")

            assert not errors, errors
            page.close()
        browser.close()
    print("PASS desktop settings telemetry toggle & feedback dialog (zh-CN + en)")
finally:
    srv.shutdown()
    srv.server_close()
