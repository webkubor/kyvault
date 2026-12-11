// Spotlight-style "find a password" panel (menu bar / ⌥⌘K).
// Lists metadata only. A value leaves the vault only through copy_secret
// (30 s auto-clear) or the native reveal sheet in the main window.

import { normalizeLang, translate } from './i18n.js';
import { credentialSymbol, platformMark } from './platform-icon.js';
import { credentialParts, credentialTitle, matchesCredential, platformKey } from './vault.js';

const $ = selector => document.querySelector(selector);
const core = () => globalThis.__TAURI__?.core;
const invoke = (cmd, args = {}) => core() ? Promise.resolve(core().invoke(cmd, args)) : Promise.reject(new Error('no-bridge'));
const listen = (event, fn) => globalThis.__TAURI__?.event?.listen?.(event, fn) ?? Promise.resolve(() => {});

const LIMIT = 40;
let lang = 'zh-CN';
let index = null;
let options = [];
let active = 0;
let busy = false;
let closeTimer;
const t = (key, vars) => translate(lang, key, vars);
const input = $('#lk-query');

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function paintStatic() {
  document.documentElement.lang = lang;
  document.title = t('lookup.title');
  input.placeholder = t('lookup.placeholder');
  input.setAttribute('aria-label', t('lookup.title'));
  $('#lk-hint-copy').textContent = t('lookup.hintCopy');
  $('#lk-hint-show').textContent = t('lookup.hintShow');
  $('#lk-hint-close').textContent = t('lookup.hintClose');
  $('#lk-locked-title').textContent = t('lookup.locked.title');
  $('#lk-locked-copy').textContent = t('lookup.locked.copy');
  $('#lk-unlock').textContent = t('lookup.unlock');
}

function status(key, vars) {
  $('#lk-status').textContent = key ? t(key, vars) : '';
}

function option(entry, i) {
  const parts = credentialParts(entry, lang);
  const row = el('li', 'lk-option');
  row.id = 'lk-opt-' + i;
  row.setAttribute('role', 'option');
  row.dataset.index = i;
  row.append(platformMark(credentialSymbol(entry), parts.platform));
  const text = el('span', 'cred-text');
  const title = el('span', 'cred-title');
  title.append(el('strong', '', parts.platform));
  if (parts.purpose) title.append(el('span', 'cred-purpose', parts.purpose));
  const meta = el('span', 'cred-meta');
  if (parts.kind) meta.append(el('span', 'kind-chip', parts.kind));
  if (parts.account) meta.append(el('span', 'cred-account', parts.account));
  text.append(title, meta);
  const show = el('button', 'quiet lk-show', t('lookup.show'));
  show.type = 'button';
  show.tabIndex = -1;
  show.addEventListener('click', event => {
    event.stopPropagation();
    reveal(entry);
  });
  row.append(text, show);
  row.addEventListener('mousemove', () => setActive(i, false));
  row.addEventListener('click', () => copy(entry));
  return row;
}

function render() {
  const list = $('#lk-results');
  const locked = Boolean(index?.locked);
  $('#lk-locked').hidden = !locked;
  input.disabled = locked;
  options = [];
  const nodes = [];
  const secrets = locked ? [] : (index?.secrets || []);
  const q = input.value.trim();
  const caption = key => {
    const li = el('li', 'lk-caption', t(key));
    li.setAttribute('role', 'presentation');
    return li;
  };
  const push = entry => {
    nodes.push(option(entry, options.length));
    options.push(entry);
  };
  if (q) {
    const hits = secrets.filter(entry => matchesCredential(entry, q)).slice(0, LIMIT);
    if (hits.length) nodes.push(caption('lookup.matches'));
    hits.forEach(push);
  } else if (secrets.length) {
    const byRef = new Map(secrets.map(entry => [entry.reference, entry]));
    const recent = (index.recent || []).map(ref => byRef.get(ref)).filter(Boolean).slice(0, 5);
    if (recent.length) {
      nodes.push(caption('lookup.recent'));
      recent.forEach(push);
    }
    const seen = new Set(recent.map(entry => entry.reference));
    const rest = secrets.filter(entry => !seen.has(entry.reference))
      .sort((a, b) => platformKey(a).localeCompare(platformKey(b)))
      .slice(0, LIMIT - recent.length);
    if (rest.length) nodes.push(caption('lookup.all'));
    rest.forEach(push);
  }
  list.replaceChildren(...nodes);
  const empty = $('#lk-empty');
  empty.hidden = locked || options.length > 0;
  empty.textContent = secrets.length ? t('lookup.empty') : t('lookup.none');
  setActive(0, true);
}

function setActive(i, scroll) {
  active = Math.max(0, Math.min(i, options.length - 1));
  document.querySelectorAll('.lk-option').forEach(row => {
    const on = Number(row.dataset.index) === active;
    row.setAttribute('aria-selected', String(on));
    if (on && scroll) row.scrollIntoView({ block: 'nearest' });
  });
  if (options.length) input.setAttribute('aria-activedescendant', 'lk-opt-' + active);
  else input.removeAttribute('aria-activedescendant');
}

async function load(query) {
  clearTimeout(closeTimer);
  try { index = await invoke('lookup_index'); } catch { index = null; }
  lang = normalizeLang(index?.lang || lang);
  paintStatic();
  if (typeof query === 'string') input.value = query;
  status(null);
  render();
  if (index?.locked) $('#lk-unlock').focus();
  else { input.focus(); input.select(); }
}

function close() {
  invoke('close_lookup').catch(() => {});
  input.value = '';
  status(null);
}

async function copy(entry) {
  if (busy || !entry) return;
  busy = true;
  try {
    await invoke('copy_secret', { reference: entry.reference });
    status('lookup.copied', { title: credentialTitle(entry, lang) });
    closeTimer = setTimeout(close, 900);
  } catch {
    status('lookup.failed');
    await load();
  } finally { busy = false; }
}

async function reveal(entry) {
  if (busy || !entry) return;
  try { await invoke('reveal_in_main', { reference: entry.reference }); input.value = ''; }
  catch { status('lookup.failed'); }
}

input.addEventListener('input', () => { status(null); render(); });
document.addEventListener('keydown', event => {
  if (event.isComposing || event.keyCode === 229) return;
  if (event.key === 'Escape') { event.preventDefault(); close(); return; }
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    setActive(active + (event.key === 'ArrowDown' ? 1 : -1), true);
    return;
  }
  if (event.key === 'Enter' && options.length && document.activeElement === input) {
    event.preventDefault();
    if (event.metaKey || event.ctrlKey) reveal(options[active]);
    else copy(options[active]);
  }
});
$('#lk-unlock').addEventListener('click', async () => {
  try { await invoke('unlock_app'); } catch { /* the panel reloads either way */ }
  await load();
});

let lastTouch = 0;
document.addEventListener('keydown', () => {
  if (index?.locked || Date.now() - lastTouch < 15000) return;
  lastTouch = Date.now();
  invoke('touch_activity').catch(() => {});
});

listen('lookup-open', event => load(event.payload ?? undefined));
listen('app-locked', () => { index = { locked: true, secrets: [], recent: [], lang }; render(); });
window.addEventListener('focus', () => { if (!busy) load(); });
await load();
