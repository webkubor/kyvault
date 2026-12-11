import { $, el, formField, invoke, state } from './core.js';
import { onLanguageChanged } from './lang.js';
import { w } from './workspace-copy.js';
import { originalFromFile, validOriginal } from './workspace-files.js';

// 私密收藏只新建 private。drafts/shares/feedback 是 0.3.x 留下的旧文档：
// 照常列出、可读、可删，旧草稿可原地编辑，但不再新建。
const views = ['private'];
const legacyLabel = {drafts: 'legacyDraft', shares: 'legacyShare', feedback: 'legacyFeedback'};
let current;
let view;
let confirmLeave;
const searches = new Map();

function label(tag, key, cls) {
  const node = el(tag, cls, w(key));
  node.dataset.workspaceLabel = key;
  return node;
}
onLanguageChanged(() => {
  $('#workspace')?.querySelectorAll('[data-workspace-label]').forEach(node => {
    node.textContent = w(node.dataset.workspaceLabel);
  });
});

export function workspaceHasPendingWork() { return Boolean(current?.busy || current?.dirty); }

export function canLeaveWorkspace() {
  if (!current || state.locked) return true;
  if (current.busy) return false;
  if (!current.dirty) return true;
  return confirmAction('discard', 'discardAction');
}

function confirmAction(question, action) {
  if (confirmLeave) return confirmLeave.promise;
  const dialog = el('dialog', 'wk-confirm');
  const yes = label('button', action, 'primary');
  const no = label('button', 'cancel');
  dialog.setAttribute('aria-label', w(question));
  dialog.append(label('p', question), no, yes);
  $('#workspace').append(dialog);
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  const finish = answer => {
    dialog.close();
    dialog.remove();
    confirmLeave = null;
    resolve(answer);
  };
  confirmLeave = { promise, finish };
  yes.onclick = () => finish(true);
  no.onclick = () => finish(false);
  dialog.oncancel = event => { event.preventDefault(); finish(false); };
  dialog.showModal();
  no.focus();
  return promise;
}

export function closeWorkspace() {
  confirmLeave?.finish(false);
  current = null;
  view = null;
  searches.clear();
  const root = $('#workspace');
  if (!root) return;
  root.replaceChildren();
  root.hidden = true;
}

export async function openWorkspace(next) {
  closeWorkspace();
  if (state.locked || !views.includes(next)) return;
  view = next;
  $('#workspace').hidden = false;
  return list();
}

function screen() {
  const root = $('#workspace');
  const panel = el('fieldset', 'wk-panel');
  const status = el('p', 'wk-status');
  status.setAttribute('role', 'status');
  const page = { panel, status, busy: false, dirty: false };
  current = page;
  root.replaceChildren(panel, status);
  return page;
}

const live = page => current === page && !state.locked;
function message(page, key) {
  if (!live(page)) return;
  page.status.replaceChildren(...(key ? [label('span', key)] : []));
}
async function run(page, action, failure = 'error') {
  if (!live(page) || page.busy) return;
  page.busy = page.panel.disabled = true;
  message(page);
  try { await action(); }
  catch { message(page, failure); }
  finally { page.busy = page.panel.disabled = false; }
}
function button(key, action, primary = false) {
  const btn = label('button', key, primary ? 'primary' : '');
  btn.type = 'button';
  btn.onclick = action;
  return btn;
}
function bar(...children) {
  const row = el('div', 'wk-actions');
  row.append(...children);
  return row;
}
function field(key, control) {
  return formField(label('span', key), control);
}
function content(parent, record) {
  if (record.body) parent.append(el('p', 'wk-body', record.body));
  if (validOriginal(record.image)) {
    const img = el('img', 'wk-image');
    img.alt = w('image');
    img.src = record.image;
    parent.append(img);
  }
}
function read(kind, id) { return invoke('workspace_read', {kind, id}); }
function save(kind, record) {
  return invoke('workspace_save', {kind, id: record.id ?? null, title: record.title, body: record.body, image: record.image || ''});
}
export function refreshPrivateList() {
  if (!state.locked) return current?.refreshPrivate?.();
}

async function list() {
  const page = screen();
  const toolbar = el('div', 'wk-actions wk-library-intro');
  toolbar.append(label('p', 'privateHint'), button('newPrivate', () => editor('private'), true));
  const query = el('input');
  query.type = 'search';
  query.disabled = true;
  query.value = searches.get(view) || '';
  const rows = el('div', 'wk-list wk-library-rows');
  page.panel.classList.add('wk-library');
  const searchField = field('privateSearch', query);
  const box = el('span', 'wk-library-search');
  const icon = el('span', 'search-icon');
  icon.setAttribute('aria-hidden', 'true');
  box.append(icon, query);
  searchField.append(box);
  page.panel.append(toolbar, searchField, rows);
  message(page, 'loading');
  let entries = [];
  let revision = 0;
  const render = () => {
    rows.replaceChildren();
    for (const entry of entries.filter(r => r.title.toLowerCase().includes(query.value.trim().toLowerCase()))) {
      const row = el('button', 'wk-row');
      row.append(el('span', 'wk-row-title', entry.title));
      if (legacyLabel[entry.kind]) row.append(label('span', legacyLabel[entry.kind], 'wk-muted'));
      row.onclick = () => run(page, async () => {
        const record = await read(entry.kind, entry.id);
        if (live(page)) detail(entry.kind, record);
      });
      rows.append(row);
    }
    if (!rows.childElementCount) {
      const filtered = Boolean(query.value.trim());
      rows.append(label('p', filtered ? 'noMatches' : 'empty_private', 'wk-muted'));
      if (filtered) rows.append(button('clearSearch', () => {
        query.value = '';
        searches.delete(view);
        render();
        query.focus();
      }));
    }
  };
  query.oninput = () => { searches.set(view, query.value); render(); };
  async function reload(initial = false) {
    const request = ++revision;
    try {
      const latest = await invoke('workspace_list');
      if (!live(page) || request !== revision) return;
      entries = latest;
      render();
      query.disabled = false;
      message(page);
      if (initial && document.activeElement === document.body) query.focus();
    } catch {
      if (!live(page) || request !== revision) return;
      message(page, 'error');
      page.status.append(button('retry', () => reload()));
    }
  }
  page.refreshPrivate = () => reload();
  await reload(true);
}

function legacyBody(kind, record) {
  if (kind !== 'feedback') return record;
  try { return {body: JSON.parse(record.body).comment || ''}; }
  catch { return {body: ''}; }
}

function detail(kind, record) {
  const page = screen();
  const actions = bar(button('returnPrivate', () => list()));
  const heading = el('h2', '', record.title);
  heading.tabIndex = -1;
  page.panel.append(actions, heading);
  if (legacyLabel[kind]) page.panel.append(label('p', 'legacyNote', 'wk-muted'));
  heading.focus();
  content(page.panel, legacyBody(kind, record));
  // 旧草稿仍可原地编辑；旧分享和反馈只读，只能删除。
  if (kind === 'private' || kind === 'drafts') actions.append(button('edit', () => editor(kind, record)));
  actions.append(button('delete', () => run(page, async () => {
    if (!await confirmAction('deleteQuestion', 'delete') || !live(page)) return;
    await invoke('workspace_delete', {kind, id: record.id});
    if (live(page)) await list();
  })));
}

function editor(kind, existing) {
  const page = screen();
  const title = el('input');
  const body = el('textarea');
  title.value = existing?.title || '';
  body.value = existing?.body || '';
  let image = existing?.image || null;
  const preview = el('div');
  const file = el('input');
  file.type = 'file';
  file.accept = 'image/png,image/jpeg,image/webp';
  const update = () => {
    preview.replaceChildren();
    if (image) {
      content(preview, {image});
      preview.append(button('remove', () => { image = null; page.dirty = true; update(); }));
    }
  };
  const attach = source => run(page, async () => {
    const result = await originalFromFile(source);
    if (live(page)) { image = result; page.dirty = true; update(); }
  }, 'badImage');
  file.onchange = () => {
    const source = file.files[0];
    file.value = '';
    if (source) attach(source);
  };
  page.panel.ondragover = event => { if (event.dataTransfer.types.includes('Files')) event.preventDefault(); };
  page.panel.ondrop = event => {
    event.preventDefault();
    if (event.dataTransfer.files.length) attach(event.dataTransfer.files[0]);
  };
  title.oninput = body.oninput = () => { page.dirty = true; };
  const cancel = button('cancel', async () => {
    if (!await canLeaveWorkspace() || !live(page)) return;
    page.dirty = false;
    if (existing) detail(kind, existing);
    else list();
  });
  const submit = button('save', () => run(page, async () => {
    const record = { id: existing?.id, title: title.value.trim(), body: body.value, image };
    if (!record.title || (!record.body.trim() && !image)) return message(page, 'invalid');
    if (new TextEncoder().encode(record.title).length > 512 || /[\u0000-\u001f\u007f-\u009f]/u.test(record.title) || new TextEncoder().encode(record.body).length > 1024 * 1024) return message(page, 'size');
    record.id = await save(kind, record);
    if (live(page)) {
      const filter = searches.get(view)?.trim().toLowerCase();
      if (filter && !record.title.toLowerCase().includes(filter)) searches.delete(view);
      detail(kind, record);
    }
  }), true);
  page.panel.append(field('title', title), field('body', body), label('p', 'imageHint', 'wk-muted'), field('attach', file), preview, bar(cancel, submit));
  update();
  title.focus();
}
