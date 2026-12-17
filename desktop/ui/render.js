// List + detail rendering for the Ky desktop UI. All user-visible strings
// come from the i18n dictionary via t().
//
// Narrow windows use a detail sheet; the wide vault view keeps the list visible.

import { state, $, $$, el, showEl, invoke, formatWhen, firstLine, setError, setStatus, relocalizeMessages } from './core.js';
import { t } from './lang.js';

import { credentialSymbol, platformMark } from './platform-icon.js';
import { credentialParts, credentialTitle, groupByPlatform, searchCredentials, platformKey } from './vault.js';

export const VIEW_META = {
  history: 'view.history',
  vault: 'view.vault',
  settings: 'view.settings',
};

const PIN_KEY = 'ky_pinned_history';
let historyType = 'all';

function getPinnedSet() {
  try {
    return new Set(JSON.parse(localStorage.getItem(PIN_KEY) || '[]'));
  } catch {
    return new Set();
  }
}

function togglePin(id) {
  const set = getPinnedSet();
  const key = String(id);
  if (set.has(key)) set.delete(key);
  else set.add(key);
  localStorage.setItem(PIN_KEY, JSON.stringify([...set]));
  renderList();
}

function entryCategory(entry) {
  if (entry.image) return 'image';
  const body = String(entry.preview || entry.text || '').trim();
  if (/^https?:\/\/\S+/i.test(body)) return 'link';
  return 'text';
}

function navKey(view) {
  return view === 'ai-billing' ? 'nav.aiBilling' : 'nav.' + view;
}

// The view heading derives from the view, so it can be re-rendered whenever
// the language changes.
export function renderViewHeading() {
  const key = VIEW_META[state.view] || 'view.history';
  const search = $('#search');
  search.placeholder = t(isSecretView() ? 'vault.search' : 'search.placeholder');
  search.setAttribute('aria-label', search.placeholder);
  $('#view-title').textContent = VIEW_META[state.view] ? t(`${key}.title`) : t(navKey(state.view));
  for (const item of $$('.nav-item')) item.title = t(navKey(item.dataset.view));
}

export function renderAddLabel() {
  const add = $('#add');
  add.hidden = state.view !== 'vault';
  if (!add.hidden) add.textContent = t('action.add.credential');
}

export function renderMonitorState() {
  const on = Boolean(state.snapshot && state.snapshot.monitoring);
  const box = $('#monitoring');
  if (box && state.snapshot) box.checked = on;
  $('#capture').hidden = state.view !== 'history';
}

// Re-render every dynamic surface that can carry language-dependent text.
export function relocalizeDynamic() {
  relocalizeMessages();
  renderViewHeading();
  renderAddLabel();
  renderMonitorState();
  renderList();
  renderDetail();
  const credential = $('#credential');
  if (credential.open) $('#credential-title').textContent = t('cred.title');
}

export function isSecretView() {
  return state.view === 'vault';
}

export function currentEntries() {
  if (!state.snapshot) return [];
  switch (state.view) {
    case 'history':
      return state.snapshot.entries;
    case 'vault':
      return state.snapshot.secrets || [];
    default:
      return [];
  }
}

export function entryKey(entry) {
  return isSecretView() ? `ref:${entry.reference}` : `id:${entry.id}`;
}

/// 字节数 → 人类可读（"1.2 MB"）。图片条目的体积标注。
function formatSize(bytes) {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function entryTitle(e) {
  if (e.image) return t('entry.imageAlt');
  if (e.snippet) return e.snippet;
  // 敏感条目在列表里只给类型，不露原文的任何一行。
  if (e.secret_kind) return t('entry.secret', { kind: e.secret_kind });
  if (e.redacted) return t('entry.redacted');
  return firstLine(e.text) || t('entry.text');
}

function entrySubtitle(e) {
  if (e.redacted) return '';
  return (e.text || '').replace(/\s+/g, ' ').trim() || '';
}

function stashButton(entry, className) {
  const stash = el('button', className, t('action.stashSecret'));
  stash.type = 'button';
  stash.addEventListener('click', (event) => {
    event.stopPropagation();
    window.dispatchEvent(new CustomEvent('ky-stash-secret', { detail: { id: entry.id } }));
  });
  return stash;
}

function matched(entries) {
  const q = state.filter.trim().toLowerCase();
  if (!q) return entries;
  if (isSecretView()) return searchCredentials(entries, q);
  return entries.filter((e) => {
    const title = entryTitle(e);
    const subtitle = entrySubtitle(e);
    return title.toLowerCase().includes(q) || subtitle.toLowerCase().includes(q);
  });
}

function emptyTitle() {
  switch (state.view) {
    case 'history': return t('empty.history.title');
    case 'vault': return t('empty.vault.title');
    default: return t('empty.nomatch.title');
  }
}

function emptyCopy() {
  switch (state.view) {
    case 'history': return t('empty.history.copy');
    case 'vault': return t('empty.vault.copy');
    default: return t('empty.nomatch.copy');
  }
}

export function renderList() {
  const list = $('#entries');
  const entries = currentEntries();
  list.className = '';
  if (isSecretView() && state.snapshot && entries.length) return renderVault(list, entries);
  const filtered = matched(entries);
  const pinned = state.view === 'history' ? getPinnedSet() : new Set();
  const visible = (state.view === 'history' && historyType !== 'all')
    ? filtered.filter((e) => (historyType === 'pinned' ? pinned.has(String(e.id)) : entryCategory(e) === historyType))
    : filtered;
  if (state.view === 'history') {
    visible.sort((a, b) => Number(pinned.has(String(b.id))) - Number(pinned.has(String(a.id))));
  }
  list.replaceChildren();
  showEl($('#empty'), visible.length === 0);

  if (state.view === 'history' && entries.length) {
    const bar = el('div', 'hist-filter-bar');
    const defs = [
      ['all', `全部 ${filtered.length}`],
      ['text', '文本'],
      ['image', '图片'],
      ['link', '链接'],
      ['pinned', `置顶 ${filtered.filter((e) => pinned.has(String(e.id))).length}`],
    ];
    for (const [k, label] of defs) {
      const chip = el('button', `hist-chip${historyType === k ? ' active' : ''}`, label);
      chip.type = 'button';
      chip.addEventListener('click', () => {
        historyType = k;
        renderList();
      });
      bar.appendChild(chip);
    }
    list.appendChild(bar);
  }

  if (!state.snapshot) {
    $('#empty-title').textContent = t('loading.title');
    $('#empty-copy').textContent = t('loading.copy');
    return;
  }
  if (entries.length === 0) {
    $('#empty-title').textContent = emptyTitle();
    $('#empty-copy').textContent = emptyCopy();
    return;
  }
  if (visible.length === 0) {
    $('#empty-title').textContent = t('empty.nomatch.title');
    $('#empty-copy').textContent = t('empty.nomatch.copy');
    return;
  }
  visible.forEach((entry) => list.appendChild(renderEntry(entry, pinned)));
}

/* ---------- vault: platforms → entries → detail ---------- */

function caption(text, extra) {
  const item = el('li', 'vault-caption');
  item.append(el('h2', '', text));
  if (extra) item.append(el('span', '', extra));
  return item;
}

function credentialRow(entry, withPlatform) {
  const parts = credentialParts(entry, state.lang);
  const item = el('li', 'entry-wrap cred-item');
  const btn = el('button', 'entry cred-row');
  btn.type = 'button';
  btn.append(platformMark(credentialSymbol(entry), parts.platform));
  const text = el('span', 'cred-text');
  const title = el('span', 'entry-title cred-title');
  if (withPlatform) {
    title.append(el('strong', '', parts.platform));
    if (parts.purpose) title.append(el('span', 'cred-purpose', parts.purpose));
  } else {
    title.append(el('strong', '', parts.purpose || parts.kind || parts.platform));
  }
  const meta = el('span', 'cred-meta');
  if (parts.kind && (withPlatform || parts.purpose)) meta.append(el('span', 'kind-chip', parts.kind));
  if (parts.account) meta.append(el('span', 'cred-account', parts.account));
  else if (parts.note) meta.append(el('span', 'cred-account', parts.note));
  text.append(title, meta);
  btn.append(text);
  btn.dataset.entryKey = entryKey(entry);
  btn.setAttribute('aria-pressed', String(entryKey(entry) === state.selectedId));
  btn.addEventListener('click', () => select(entry));
  const copy = el('button', 'row-copy', t('vault.copyShort'));
  copy.type = 'button';
  copy.setAttribute('aria-label', t('vault.copyAria', { title: credentialTitle(entry, state.lang) }));
  copy.addEventListener('click', event => {
    event.stopPropagation();
    window.dispatchEvent(new CustomEvent('ky-copy-secret', { detail: { reference: entry.reference } }));
  });
  item.append(btn, copy);
  return item;
}

function platformTile(group) {
  const tile = el('button', 'platform-tile');
  tile.type = 'button';
  tile.dataset.platform = group.key;
  tile.append(platformMark(group.symbol, group.label));
  const words = el('span', 'tile-text');
  words.append(el('strong', '', group.label), el('span', '', t('vault.count', { n: group.entries.length })));
  tile.append(words);
  tile.addEventListener('click', () => {
    state.platform = group.key;
    renderList();
    $('#entries .cred-row')?.focus({ preventScroll: true });
  });
  return tile;
}

function renderVault(list, entries) {
  showEl($('#empty'), false);
  const q = state.filter.trim();
  const rows = [];
  if (q) {
    const hits = searchCredentials(entries, q);
    if (!hits.length) {
      list.replaceChildren();
      $('#empty-title').textContent = t('empty.nomatch.title');
      $('#empty-copy').textContent = t('vault.nomatch.copy');
      return showEl($('#empty'), true);
    }
    rows.push(caption(t('vault.results', { n: hits.length })));
    hits.forEach(entry => rows.push(credentialRow(entry, true)));
  } else if (state.platform) {
    const group = groupByPlatform(entries, state.lang).find(g => g.key === state.platform);
    if (!group) {
      state.platform = '';
      return renderVault(list, entries);
    }
    const hero = el('li', 'platform-hero');
    const back = el('button', 'icon');
    back.type = 'button';
    back.dataset.action = 'all-platforms';
    back.setAttribute('aria-label', t('vault.allPlatforms'));
    back.title = t('vault.allPlatforms');
    back.append(el('span', 'back-icon'));
    back.addEventListener('click', () => {
      state.platform = '';
      closeDetail();
      $(`.platform-tile[data-platform="${CSS.escape(group.key)}"]`)?.focus({ preventScroll: true });
    });
    const words = el('div', 'hero-text');
    words.append(el('h2', '', group.label), el('p', '', t('vault.count', { n: group.entries.length })));
    hero.append(back, platformMark(group.symbol, group.label), words);
    rows.push(hero);
    group.entries.forEach(entry => rows.push(credentialRow(entry, false)));
  } else {
    const byRef = new Map(entries.map(entry => [entry.reference, entry]));
    const recent = (state.snapshot.recent || []).map(ref => byRef.get(ref)).filter(Boolean).slice(0, 4);
    if (recent.length) {
      rows.push(caption(t('vault.recent')));
      recent.forEach(entry => rows.push(credentialRow(entry, true)));
    }
    const groups = groupByPlatform(entries, state.lang);
    rows.push(caption(t('vault.platforms'), t('vault.summary', { p: groups.length, n: entries.length })));
    const grid = el('li', 'platform-grid');
    groups.forEach(group => grid.append(platformTile(group)));
    rows.push(grid);
  }
  list.className = 'vault-list';
  list.replaceChildren(...rows);
}

export function selectCredential(reference) {
  const entry = (state.snapshot?.secrets || []).find(item => item.reference === reference);
  if (!entry) return false;
  state.platform = platformKey(entry);
  select(entry);
  return true;
}

export function leavePlatform() {
  if (!isSecretView() || !state.platform || state.filter) return false;
  const key = state.platform;
  state.platform = '';
  renderList();
  $(`.platform-tile[data-platform="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
  return true;
}

function renderEntry(entry, pinned = getPinnedSet()) {
  const wrap = el('div', 'entry-wrap');
  const isPinned = state.view === 'history' && pinned.has(String(entry.id));
  if (isPinned) wrap.classList.add('pinned');
  const btn = el('button', 'entry');
  btn.type = 'button';
  if (entry.image) {
    // 图片条目：缩略图 + 尺寸信息；点击复制（与文本一致，主动作在监听器里）。
    const thumb = el('img', 'entry-thumb');
    thumb.alt = t('entry.imageAlt');
    thumb.loading = 'lazy';
    invoke('get_entry_image', { id: entry.id })
      .then((res) => {
        if (res && typeof res.png === 'string') thumb.src = `data:image/png;base64,${res.png}`;
      })
      .catch(() => {});
    btn.appendChild(thumb);
    const meta = el('span', 'entry-meta');
    meta.appendChild(el('span', '', `${entry.image.width}×${entry.image.height}`));
    meta.appendChild(el('span', '', formatSize(entry.image.png_len)));
    if (entry.source) meta.appendChild(el('span', 'entry-source', t('entry.source', { app: entry.source })));
    btn.appendChild(meta);
  } else {
    btn.appendChild(el('span', 'entry-title', entryTitle(entry)));
    const meta = el('span', 'entry-meta');
    meta.appendChild(el('span', '', formatWhen(entry.created_at)));
    if (entry.source) meta.appendChild(el('span', 'entry-source', t('entry.source', { app: entry.source })));
    if (entry.redacted) meta.appendChild(el('span', 'badge', t(entry.secret_kind ? 'badge.secret' : 'badge.redacted')));
    if (entry.snippet) meta.appendChild(el('span', 'badge', `v${entry.version || 1}`));
    btn.appendChild(meta);
    const sub = entrySubtitle(entry);
    if (sub && sub !== entryTitle(entry)) btn.appendChild(el('span', 'entry-subtitle', sub));
  }
  btn.dataset.entryKey = entryKey(entry);
  btn.setAttribute('aria-pressed', String(entryKey(entry) === state.selectedId));
  {
    // 历史/片段：核心动作是「点一下就复制到剪贴板」，一步到位。
    btn.addEventListener('click', async () => {
      try {
        await invoke('copy_entry', { id: entry.id });
        setStatus('status.entryCopied');
      } catch {
        setError('err.generic');
      }
    });
    // 详情（显示原文/存为片段/删除）收进二级入口，不干扰主动作。
    const more = el('button', 'entry-more');
    more.type = 'button';
    more.textContent = '⋯';
    more.setAttribute('aria-label', t('action.entryDetail'));
    more.title = t('action.entryDetail');
    more.addEventListener('click', () => select(entry));
    wrap.appendChild(btn);
    if (state.view === 'history') {
      const pinBtn = el('button', `entry-pin${isPinned ? ' active' : ''}`, isPinned ? '已置顶' : '置顶');
      pinBtn.type = 'button';
      pinBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        togglePin(entry.id);
      });
      wrap.appendChild(pinBtn);
    }
    if (entry.secret_kind && state.view === 'history') wrap.appendChild(stashButton(entry, 'quiet'));
    wrap.appendChild(more);
    return wrap;
  }
}

export function setView(view) {
  state.view = view;
  const collection = view === 'history' || view === 'vault';
  const workspace = view === 'private';
  showEl($('#home'), view === 'home');
  showEl($('#ai-billing'), view === 'ai-billing');
  showEl($('#privacy'), view === 'privacy');
  showEl($('#import-open'), view === 'vault');
  showEl($('#agents'), view === 'agents');
  showEl($('#account'), view === 'account');
  showEl($('#toolbar'), view !== 'home');
  $('main').dataset.view = view;
  showEl($('#collection-panes'), collection);
  showEl($('#workspace'), workspace);
  state.selectedId = null;
  state.entry = null;
  state.filter = '';
  state.platform = '';
  $('#search').value = '';
  showEl($('#add'), view !== 'settings' && view !== 'ai-billing' && view !== 'agents');
  showEl($('#search-row'), collection);
  showEl($('#library'), view !== 'settings' && view !== 'ai-billing' && view !== 'agents');
  showEl($('#settings'), view === 'settings');
  $$('.nav-item').forEach((b) =>
    b.setAttribute('aria-current', b.dataset.view === view ? 'page' : 'false')
  );
  renderViewHeading();
  renderAddLabel();
  renderMonitorState();
  renderList();
  renderDetail();
}

function select(entry) {
  state.selectedId = entryKey(entry);
  state.entry = entry;
  renderList();
  renderDetail();
  const target = $('#detail [data-action="show-secret"]') || $('#detail .detail-head button');
  target?.focus({ preventScroll: true });
}

function selectedEntry() {
  if (!state.snapshot) return null;
  return currentEntries().find((e) => entryKey(e) === state.selectedId) || null;
}

export function closeDetail() {
  const prior = state.selectedId;
  state.selectedId = null;
  state.entry = null;
  renderList();
  renderDetail();
  const source = $$('.entry').find(button => button.dataset.entryKey === prior);
  source?.focus();
}

/* ---------- detail sheet ---------- */

export function renderDetail() {
  const pane = $('#detail');
  const entry = selectedEntry();
  if (state.view === 'settings' || !entry) {
    pane.replaceChildren();
    showEl(pane, false);
    return;
  }
  pane.replaceChildren();

  const head = el('div', 'detail-head');
  const back = el('button', 'icon');
  back.type = 'button';
  back.dataset.action = 'close-detail';
  back.setAttribute('aria-label', t('action.back'));
  back.appendChild(el('span', 'back-icon', ''));
  head.appendChild(back);
  if (isSecretView()) {
    const parts = credentialParts(entry, state.lang);
    head.classList.add('cred-head');
    head.appendChild(platformMark(credentialSymbol(entry), parts.platform));
    const words = el('div', 'hero-text');
    words.append(el('h2', '', parts.platform), el('p', '', parts.purpose || parts.kind));
    head.appendChild(words);
    pane.appendChild(head);

    const field = el('div', 'vault-value');
    field.append(el('span', 'value-label', parts.kind || t('vault.value')), el('span', 'masked-value', '••••••••••••'));
    const buttons = el('div', 'value-actions');
    const copy = el('button', 'primary', t('vault.copyValue'));
    copy.type = 'button';
    copy.dataset.action = 'copy-secret';
    buttons.append(copy);
    if (state.snapshot.native_reveal) {
      const reveal = el('button', '', t('vault.show'));
      reveal.type = 'button';
      reveal.dataset.action = 'show-secret';
      buttons.append(reveal);
    }
    const rotate = el('button', 'quiet', t('vault.rotate'));
    rotate.type = 'button';
    rotate.dataset.action = 'rotate-secret';
    buttons.append(rotate);
    field.append(buttons, el('p', 'hint', t('vault.clearHint')));

    const metadata = el('dl', 'vault-fields');
    for (const [label, value] of [['vault.account', parts.account], ['vault.note', parts.note], ['vault.platform', parts.platform], ['vault.kindLabel', entry.kind]]) {
      if (value) metadata.append(el('dt', '', t(label)), el('dd', '', value));
    }
    const refRow = el('div', 'ref-row');
    const refText = el('div', 'ref-text');
    refText.append(el('span', 'value-label', t('vault.reference')), el('code', '', entry.reference));
    if (entry.aliases?.length) refText.append(el('span', 'hint', t('vault.aliases', { list: entry.aliases.join(', ') })));
    const copyRef = el('button', 'quiet', t('action.copyReference'));
    copyRef.type = 'button';
    copyRef.dataset.action = 'copy-reference';
    refRow.append(refText, copyRef);
    pane.append(field, metadata, refRow, secretActions());
  } else {
    head.appendChild(el('h2', null, entryTitle(entry)));
    pane.appendChild(head);
    const meta = el('p', 'detail-note', t('preview.saved', { time: formatWhen(entry.created_at) }));
    pane.appendChild(meta);
    const body = el('div', 'detail-body', '…');
    pane.appendChild(body);
    if (entry.redacted) {
      // 敏感条目默认打码：不主动把原文放进 DOM。用户点"显示原文"才取。
      const reveal = el('button', '', t('action.reveal'));
      reveal.type = 'button';
      reveal.dataset.action = 'reveal-entry';
      pane.appendChild(reveal);
      body.textContent = t('preview.masked');
    }
    pane.appendChild(entryActions(entry));
    if (!entry.redacted) loadDetailText(entry, body);
  }
  showEl(pane, true);
}

function secretActions() {
  const actions = el('div', 'actions danger-zone');
  const remove = el('button', 'quiet danger', t('action.remove'));
  remove.type = 'button';
  remove.dataset.action = 'delete-secret';
  actions.appendChild(remove);
  return actions;
}

function entryActions(entry) {
  const actions = el('div', 'actions');
  const copyBtn = el('button', 'primary', t('action.copy'));
  copyBtn.type = 'button';
  copyBtn.dataset.action = 'copy-entry';
  actions.appendChild(copyBtn);
  if (entry.secret_kind) actions.appendChild(stashButton(entry, ''));
  const removeBtn = el('button', 'quiet danger', t('action.remove'));
  removeBtn.type = 'button';
  removeBtn.dataset.action = 'delete-entry';
  actions.appendChild(removeBtn);
  return actions;
}

async function loadDetailText(entry, body, reveal = false) {
  try {
    const res = await invoke('preview_text', { text: entry.text, reveal });
    body.textContent = res && typeof res.text === 'string' ? res.text : entry.text;
  } catch {
    body.textContent = entry.text;
    setError('err.generic');
  }
}

// 导出给 app.js 的事件委托：用户点"显示原文"时调用，取回并展示原文。
export function revealEntry(entry) {
  const body = document.querySelector('#detail .detail-body');
  if (body) loadDetailText(entry, body, true);
}

export function renderNoBridge() {
  state.snapshot = null;
  renderList();
  $('#empty-title').textContent = t('desktopOnly.title');
  $('#empty-copy').textContent = t('desktopOnly.copy');
}
