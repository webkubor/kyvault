import { el, invoke, setError } from './core.js';
import { currentLang, t } from './lang.js';

const services = new Map(Object.entries({
  Microphone: ['麦克风', 'Microphone', 'microphone', '录音 语音 audio recording'],
  Camera: ['摄像头', 'Camera', 'camera', '相机 摄影 视频 video'],
  ScreenCapture: ['屏幕录制', 'Screen recording', 'screen', '录屏 截屏 截图 共享屏幕'],
  AudioCapture: ['系统音频录制', 'System audio recording', 'screen', '录音'],
  Accessibility: ['辅助功能', 'Accessibility', 'accessibility', '控制'],
  ListenEvent: ['输入监控', 'Input monitoring', 'input', '键盘 鼠标 监听'],
  PostEvent: ['模拟输入', 'Simulated input', 'accessibility'],
  AppleEvents: ['自动化', 'Automation', 'automation', '控制'],
  SystemPolicyAllFiles: ['完全磁盘访问权限', 'Full Disk Access', 'fullDisk', '全盘'],
  SystemPolicyDesktopFolder: ['桌面文件夹', 'Desktop folder', 'files'],
  SystemPolicyDocumentsFolder: ['文稿文件夹', 'Documents folder', 'files', '文档'],
  SystemPolicyDownloadsFolder: ['下载文件夹', 'Downloads folder', 'files'],
  SystemPolicyNetworkVolumes: ['网络宗卷', 'Network volumes', 'files', '网络磁盘'],
  SystemPolicyRemovableVolumes: ['可移动宗卷', 'Removable volumes', 'files', '移动硬盘 U盘'],
  SystemPolicyAppBundles: ['应用管理', 'App management'],
  SystemPolicyAppData: ['其他应用的数据', 'Other app data'],
  Photos: ['照片', 'Photos'],
  PhotosAdd: ['仅添加照片', 'Add photos only'],
  Calendar: ['日历', 'Calendar'],
  Reminders: ['提醒事项', 'Reminders'],
  Contacts: ['通讯录', 'Contacts'],
  AddressBook: ['通讯录', 'Contacts'],
  BluetoothAlways: ['蓝牙', 'Bluetooth'],
  SpeechRecognition: ['语音识别', 'Speech recognition'],
  MediaLibrary: ['媒体资料库', 'Media library'],
  FocusStatus: ['专注模式状态', 'Focus status'],
  DeveloperTool: ['开发者工具', 'Developer tools'],
  FileProviderDomain: ['文件提供器', 'File provider', 'files'],
  Ubiquity: ['iCloud 云盘', 'iCloud Drive'],
  WebBrowserPublicKeyCredential: ['浏览器通行密钥', 'Browser passkeys'],
}));
const resettable = new Set([
  'Microphone', 'Camera', 'ScreenCapture', 'Accessibility', 'ListenEvent', 'AppleEvents',
  'SystemPolicyAllFiles', 'SystemPolicyDesktopFolder', 'SystemPolicyDocumentsFolder',
  'SystemPolicyDownloadsFolder', 'Photos', 'Calendar', 'AddressBook', 'SpeechRecognition',
]);
const statusLabels = new Map([
  ['allowed', ['已允许', 'Allowed']],
  ['limited', ['有限访问', 'Limited']],
  ['denied', ['已拒绝', 'Denied']],
  ['unknown', ['状态未知', 'Unknown']],
]);
const local = (zh, en) => currentLang() === 'en' ? en : zh;
const normalize = value => value.normalize('NFKC').toLowerCase();
const serviceName = key => local(...(services.get(key) || [key, key]));
const statusName = status => local(...(statusLabels.get(status) || statusLabels.get('unknown')));

function settings(target, name) {
  const button = el('button', 'quiet', t('privacy.open'));
  button.setAttribute('aria-label', t('privacy.openLabel', { name }));
  button.addEventListener('click', async () => {
    try { await invoke('open_privacy_settings', { target }); }
    catch { setError('privacy.failed'); }
  });
  return button;
}

function notice(snapshot) {
  const line = el('div', 'privacy-line');
  const words = el('div');
  const missing = !snapshot?.userAvailable && !snapshot?.systemAvailable
    ? local('无法读取应用授权记录', 'Permission records unavailable')
    : snapshot.userAvailable
      ? local('缺少系统级授权记录', 'System permission records unavailable')
      : local('缺少当前用户的授权记录', 'User permission records unavailable');
  words.append(el('strong', '', missing), el('p', '', local(
    '请检查 Ky 的完全磁盘访问权限。更改后退出并重新打开 Ky。未列出不代表未授权。',
    'Check Full Disk Access for Ky, then quit and reopen Ky after changes. Missing records do not imply denial.'
  )));
  line.append(words, settings('fullDisk', t('privacy.fullDisk')));
  return line;
}

function permissionRow(app, permission, onReset) {
  const { service, target, status } = permission;
  const row = el('div', 'ky-access-row');
  const name = serviceName(service);
  const title = el('div', 'ky-access-title');
  title.append(el('span', '', name));
  if (target) title.append(el('small', '', target));
  row.append(title, el('span', 'ky-access-status', statusName(status)),
    settings(services.get(service)?.[2] || 'privacy', name));
  if (resettable.has(service) && app.id.length <= 255 && /^[a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)+$/i.test(app.id) && onReset) {
    const all = service === 'AppleEvents' && app.permissions.filter(p => p.service === service).length > 1;
    const reset = el('button', 'ky-access-reset', all
      ? local('重置自动化', 'Reset automation') : local('重置', 'Reset'));
    reset.setAttribute('aria-label', local('重置', 'Reset') + ' ' + app.name + ' · ' + name);
    reset.addEventListener('click', async () => {
      reset.disabled = true;
      try { await onReset(app, permission); }
      finally { reset.disabled = false; }
    });
    row.append(reset);
  }
  return row;
}

function appRow({ app, entries, counts }, open, onReset) {
  const details = el('details', 'ky-access-app');
  details.dataset.appId = app.id;
  const summary = el('summary');
  const title = el('span', 'ky-access-title');
  title.append(el('strong', '', app.name));
  if (!app.id.startsWith('path:') && app.name !== app.id) title.append(el('small', '', app.id));
  const total = [...statusLabels.keys()].filter(key => counts[key])
    .map(key => statusName(key) + ' ' + counts[key]).join(' · ');
  summary.append(title, el('span', 'ky-access-count', total));
  details.append(summary);
  const fill = () => {
    if (!details.open || details.childElementCount > 1) return;
    for (const entry of entries) details.append(permissionRow(app, entry, onReset));
  };
  details.addEventListener('toggle', fill);
  details.open = open;
  fill();
  return details;
}

export function renderAccess(container, snapshot, query, onReset) {
  const prior = new Set([...container.querySelectorAll('.ky-access-app[open]')].map(node => node.dataset.appId));
  container.replaceChildren();
  if (snapshot === undefined) {
    container.append(el('p', 'privacy-info', local('正在读取应用权限…', 'Reading app permissions…')));
    return;
  }
  if (!snapshot?.userAvailable || !snapshot?.systemAvailable) container.append(notice(snapshot));
  if (!snapshot?.userAvailable && !snapshot?.systemAvailable) return;
  const terms = normalize(query || '').split(/\s+/).filter(Boolean);
  const rows = [];
  for (const app of snapshot.apps) {
    const identity = normalize(app.name + ' ' + app.id);
    const remaining = terms.filter(term => !identity.includes(term));
    const entries = app.permissions.filter(({ service, status, target }) => {
      const text = normalize([service, ...(services.get(service) || []), target, status,
        ...(statusLabels.get(status) || [])].join(' '));
      return remaining.every(term => text.includes(term));
    });
    if (!entries.length) continue;
    const counts = { allowed: 0, denied: 0, limited: 0, unknown: 0 };
    for (const entry of entries) counts[statusLabels.has(entry.status) ? entry.status : 'unknown']++;
    rows.push({ app, entries, counts });
  }
  rows.sort((a, b) => b.counts.allowed - a.counts.allowed || a.app.name.localeCompare(b.app.name, currentLang()));
  if (!rows.length) {
    container.append(el('p', 'privacy-info', terms.length ? t('privacy.none')
      : local('没有可显示的授权记录。', 'No permission records to display.')));
    return;
  }
  const info = el('p', 'ky-access-info', terms.length
    ? local(`匹配 ${rows.length} 个应用 · 仅显示符合搜索条件的记录`, `${rows.length} matching apps · Matching records only`)
    : local(`${rows.length} 个应用 · 按已允许的记录数排序`, `${rows.length} apps · Most allowed records first`));
  info.setAttribute('role', 'status');
  container.append(info);
  for (const row of rows) {
    const open = terms.length ? rows.length < 8 : prior.has(row.app.id);
    container.append(appRow(row, open, onReset));
  }
}
