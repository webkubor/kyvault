"""Exercise the main window with an in-memory bridge. Optional PNGs: KY_LIBRARY_PROOF_DIR."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
import os
import unittest

from playwright.sync_api import expect, sync_playwright


class LibraryTest(unittest.TestCase):
    def test_library(self):
        ui = Path(__file__).resolve().parents[1] / 'ui'
        with ThreadingHTTPServer(('127.0.0.1', 0), partial(SimpleHTTPRequestHandler, directory=ui)) as server:
            Thread(target=server.serve_forever, daemon=True).start()
            self.addCleanup(server.shutdown)
            with sync_playwright() as pw:
                browser = pw.chromium.launch(channel='chrome')
                page = browser.new_page(viewport={'width': 1024, 'height': 680}, reduced_motion='reduce', color_scheme='light')
                # Fake fixture values only; the token is assembled at runtime.
                page.add_init_script("""
                    const token = 'ghp_' + 'Fx7kQ2mZp9LwR4tYv8NbC3hJ6dGs1aE5abcd';
                    const docs = [
                      {kind:'drafts', id:'d1', title:'旧的想法', body:'旧草稿正文', image:''},
                      {kind:'shares', id:'s1', title:'旧的卡片', body:'旧分享正文', image:''},
                    ];
                    window.fixtureDocs = docs;
                    window.calls = [];
                    window.__TAURI__ = {event:{listen:async()=>()=>{}}, core:{invoke:async(cmd,a)=>{
                      calls.push(cmd);
                      if(cmd==='snapshot') return {entries:[
                        {id:7,created_at:0,text:'GITHUB_TOKEN ' + token,redacted:true,secret_kind:'Token',snippet:null,version:null,source:null,image:null},
                        {id:8,created_at:0,text:'普通笔记',redacted:false,secret_kind:null,snippet:null,version:null,source:null,image:null},
                      ],secrets:[],monitoring:true,guard_clear:true,lang:'zh-CN'};
                      if(cmd==='pending_requests') return [];
                      if(cmd==='secret_candidate') return {kind:'API Key',platform:'github',value:token};
                      if(cmd==='workspace_list') return docs.map(({id,title,kind})=>({id,title,kind}));
                      if(cmd==='workspace_read') return docs.find(r=>r.id===a.id && r.kind===a.kind);
                      if(cmd==='workspace_delete') { docs.splice(docs.findIndex(r=>r.id===a.id),1); return null; }
                      if(cmd==='workspace_save') {
                        if(a.kind!=='private' && !(a.kind==='drafts' && a.id)) throw '想法草稿和分享已移到 Social Hub';
                        const id=a.id || 'p' + docs.length;
                        const i=docs.findIndex(r=>r.id===id);
                        docs[i<0?docs.length:i]={...a,id}; return id;
                      }
                    }}};
                """)
                page.goto(f'http://127.0.0.1:{server.server_port}/')
                wk = page.locator('#workspace')

                def click(name):
                    wk.get_by_role('button', name=name, exact=True).click()

                def shot(name):
                    if dest := os.environ.get('KY_LIBRARY_PROOF_DIR'):
                        page.screenshot(path=str(Path(dest) / (name + '.png')))

                # Removed destinations are gone from the sidebar.
                for view in ('drafts', 'shares', 'feedback'):
                    expect(page.locator(f'.nav-item[data-view="{view}"]')).to_have_count(0)
                expect(page.locator('#flash-sound')).to_have_count(0)

                # History masks the detected secret and offers to save it.
                page.locator('.nav-item[data-view="history"]').click()
                rows = page.locator('#entries')
                expect(rows).not_to_contain_text('ghp_')
                expect(rows).to_contain_text('疑似 Token')
                expect(rows).to_contain_text('普通笔记')
                shot('history-secret')
                rows.get_by_role('button', name='存入密钥', exact=True).click()
                expect(page.locator('#credential')).to_be_visible()
                expect(page.locator('#secret-platform')).to_have_value('github')
                expect(page.locator('#credential-type')).to_have_value('API Key')
                self.assertTrue(page.evaluate("document.querySelector('#secret-value').value.startsWith('ghp_')"))
                self.assertEqual(page.locator('#secret-value').get_attribute('type'), 'password')
                page.locator('#credential .dialog-actions .close').click()
                expect(page.locator('#secret-value')).to_have_value('')

                # Private collection: legacy documents listed with a label.
                page.locator('.nav-item[data-view="private"]').click()
                expect(wk.get_by_role('button', name='旧的想法 旧草稿')).to_be_visible()
                expect(wk.get_by_role('button', name='旧的卡片 旧分享卡片')).to_be_visible()
                shot('private-legacy')
                wk.get_by_role('button', name='旧的卡片 旧分享卡片').click()
                expect(wk.get_by_text('旧分享正文')).to_be_visible()
                expect(wk.get_by_text('旧版 Ky 留下的内容', exact=False)).to_be_visible()
                expect(wk.get_by_role('button', name='编辑', exact=True)).to_have_count(0)
                click('删除')
                page.locator('.wk-confirm').get_by_role('button', name='删除', exact=True).click()
                expect(wk.get_by_role('button', name='旧的卡片 旧分享卡片')).to_have_count(0)

                # Old drafts stay editable in place, keeping their kind.
                wk.get_by_role('button', name='旧的想法 旧草稿').click()
                click('编辑')
                wk.get_by_label('正文', exact=True).fill('改过的旧草稿')
                click('保存')
                self.assertEqual(page.evaluate("fixtureDocs.find(d=>d.id==='d1').kind"), 'drafts')
                click('返回收藏列表')

                # New secure note from the main window.
                click('新建')
                wk.get_by_label('标题', exact=True).fill('门禁备用码')
                wk.get_by_label('正文', exact=True).fill('只存在本机的笔记')
                wk.locator('input[type=file]').set_input_files(str(ui / 'logo.png'))
                expect(wk.locator('.wk-image')).to_be_visible()
                click('保存')
                self.assertEqual(page.evaluate("fixtureDocs.filter(d=>d.kind==='private').length"), 1)
                click('返回收藏列表')
                query = wk.get_by_role('searchbox')
                query.fill('不存在的标题')
                click('清除搜索')
                expect(query).to_be_focused()
                expect(wk.get_by_role('button', name='门禁备用码')).to_be_visible()
                shot('private')
                self.assertNotIn('flash_history', page.evaluate('calls'))
                browser.close()


if __name__ == '__main__':
    unittest.main()
