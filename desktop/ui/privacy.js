import { $, el, invoke, state, setError } from './core.js';
import { t } from './lang.js';

let generation = 0;
let snapshot;
const permissions = ['microphone', 'camera', 'screen', 'accessibility', 'input', 'automation', 'files', 'fullDisk', 'privacy'];

function draw() {
  const results = $('#privacy-results');
  const terms = $('#privacy-search').value.toLowerCase().trim().split(/\s+/);
  const matches = text => terms.every(term => text.toLowerCase().includes(term));
  results.replaceChildren();

  function group(key, rows) {
    if (!rows.length) return;
    results.append(el('h2', '', t('privacy.' + key)), ...rows);
  }
  function row(name, hint, target) {
    const line = el('div', 'privacy-line');
    const label = el('div');
    label.append(el('strong', '', name));
    if (hint) label.append(el('p', '', hint));
    line.append(label);
    if (target) {
      const button = el('button', 'quiet', t('privacy.open'));
      button.setAttribute('aria-label', t('privacy.openLabel', { name }));
      button.addEventListener('click', async () => {
        try { await invoke('open_privacy_settings', { target }); }
        catch { setError('privacy.failed'); }
      });
      line.append(button);
    }
    return line;
  }
  function links(keys) {
    return keys.flatMap(key => {
      const name = t('privacy.' + key);
      const granted = snapshot?.[key];
      const hint = typeof granted === 'boolean'
        ? t(granted ? 'privacy.allowed' : 'privacy.denied')
        : t('privacy.hint.' + key);
      return matches([key, name, hint, t('privacy.hint.' + key)].join(' ')) ? [row(name, hint, key)] : [];
    });
  }
  group('access', links(['passwords', 'keychain']));
  group('apps', links(permissions));
  const startup = links(['loginItems']);
  if (!snapshot?.itemsAvailable) {
    startup.push(el('p', 'privacy-info', t(snapshot === undefined ? 'privacy.loading' : 'privacy.unavailable')));
  } else {
    const items = snapshot.items.filter(item => matches(item.name + ' ' + t('privacy.' + item.kind)));
    if (!snapshot.items.length && startup.length) startup.push(el('p', 'privacy-info', t('privacy.empty')));
    for (const item of items) {
      const status = item.enabled == null ? 'unknown' : item.enabled ? 'enabled' : 'disabled';
      const line = row(item.name, t('privacy.' + item.kind));
      line.append(el('span', 'badge', t('privacy.' + status)));
      startup.push(line);
    }
  }
  group('startup', startup);
  if (!results.children.length) results.append(el('p', 'privacy-info', t('privacy.none')));
}

export function clearPrivacy() {
  generation++;
  snapshot = undefined;
  $('#privacy-search').value = '';
  $('#privacy-results').replaceChildren();
}

export async function showPrivacy() {
  const request = ++generation;
  const refresh = $('#privacy-refresh');
  refresh.disabled = true;
  draw();
  const result = await invoke('privacy_snapshot').catch(() => null);
  if (request !== generation || state.locked || state.view !== 'privacy') return;
  snapshot = result;
  refresh.disabled = false;
  draw();
}

export function initPrivacy(refresh) {
  $('.nav-item[data-view="privacy"]').hidden = !/Mac/.test(navigator.platform);
  $('#privacy-search').addEventListener('input', draw);
  $('#privacy-refresh').addEventListener('click', showPrivacy);
  const dialog = $('#password-import');
  const summary = $('#import-summary');
  $('#import-open').addEventListener('click', () => {
    summary.textContent = '';
    dialog.showModal();
  });
  const select = $('#import-select');
  select.addEventListener('click', async () => {
    if (state.locked || select.disabled) return;
    select.disabled = true;
    summary.textContent = '';
    try {
      const report = await invoke('import_passwords');
      if (!report || state.locked) return;
      summary.textContent = t('import.report', report);
      if (report.imported) await refresh();
    } catch {
      summary.textContent = t('import.failed');
    } finally {
      select.disabled = false;
    }
  });
}
