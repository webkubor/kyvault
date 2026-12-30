// Ky desktop UI wiring. ES modules; helpers in core.js, rendering in
// render.js, strings in i18n.js, language glue in lang.js.
// Top-level await keeps __TAURI__ (mocked before load in tests) authoritative
// by the time the desktop flag is computed.
//
// Rule: every runtime string is passed as an i18n KEY (+ optional vars), never
// as finished text. On a language switch the keys are re-rendered, so no stale
// copy survives anywhere.

const { messages, state, $, $$, el, setStatus, snapshotReady, setError, setFormError, setConfirmText, invoke, listen, isComposing, readPref, writePref } = await import('./core.js');
const { setView, renderList, renderDetail, renderNoBridge, relocalizeDynamic, closeDetail, revealEntry, selectCredential, leavePlatform } = await import('./render.js');
const { t, applyLanguage, syncLanguageFromSnapshot, currentLang, LANG_KEY, onLanguageChanged } = await import('./lang.js');

const workspaceViews = new Set(['private']);
const { openWorkspace, closeWorkspace, canLeaveWorkspace, workspaceHasPendingWork } = await import('./workspace.js');
const { renderHome, clearHome } = await import('./home.js');
const { renderAiBilling, clearAiBilling } = await import('./ai-billing.js');
const { initPrivacy, showPrivacy, clearPrivacy } = await import('./privacy.js');
const { renderAgents, clearAgents } = await import('./agents.js');
const { renderAccount, clearAccount } = await import('./account.js');
const { installControls } = await import('./controls.js');
const { initCommandPalette } = await import('./palette.js');
const { notifyToast } = await import('./toast.js');
const { formatPasteFeedback, formatSaveToast } = await import('./secret-feedback.js');
installControls();
let epoch = 0;
let busy = false;
let captureErrorShown = false;
// 运行时判定，而不是导入期定值：Tauri v2 的 withGlobalTauri 注入的是
// window.__TAURI__，但 core 子对象是惰性填充的 —— 模块顶层 await 执行时
// core 可能还没挂上。那时候把 desktop 定成 false，会让下面整块
// `if (desktop)` 的弹框注册与轮询兜底全都不执行，Agent 的录入请求就永远
// 不会弹框（2026-11-12 实测：请求 pending、后端读得到、前端不弹）。
const desktop = Boolean(window.__TAURI__ && window.__TAURI__.core);

function wipeForms() {
  $('#secret-form').reset();
  $('#agent-request-form').reset();
}

function lockView() {}
async function refresh() {
  if (!desktop) return;
  const generation = epoch;
  try {
    const snapshot = await invoke('snapshot');
    if (generation !== epoch) return;
    if (snapshot.locked) return lockView();
    if (state.locked) return;
    if (messages.error === 'err.load') setError(null);
    renderResult(snapshot);
  } catch {
    if (generation !== epoch || state.locked) return;
    setError('err.load', null, refresh);
    setStatus('status.unavailable');
  }
}
function renderResult(snapshot) {
  state.snapshot = snapshot;
  if (state.view === 'home') renderHome(snapshot);
  $('#monitoring').checked = Boolean(snapshot.monitoring);
  $('#guard-clear').checked = Boolean(snapshot.guard_clear);
  $('#telemetry').checked = snapshot.telemetry !== false;
  $('#language').value = currentLang();
  renderList();
  renderDetail();
  if (!state.locked) snapshotReady();
}
async function action(command, args, messageKey, errorTarget) {
  if (busy || state.locked) return false;
  busy = true;
  const generation = epoch;
  setError(null);
  try {
    const result = await invoke(command, args);
    if (generation !== epoch) return false;
    // Only snapshot-shaped results redraw the library (set_monitoring returns
    // a bool, copy_* return void).
    if (result && typeof result === 'object' && Array.isArray(result.entries)) {
      if (result.locked) return lockView();
      renderResult(result);
    }
    setStatus(messageKey);
    return true;
  } catch {
    if (errorTarget) setFormError(errorTarget, 'err.generic');
    else setError('err.generic');
    return false;
  } finally { busy = false; }
}
function confirm(titleKey, copyKey, labelKey, vars) {
  const dialog = $('#confirm');
  setConfirmText({ titleKey, copyKey, labelKey, vars });
  dialog.returnValue = '';
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'yes' && !state.locked), { once: true });
  });
}
$('#confirm-action').addEventListener('click', () => $('#confirm').close('yes'));
$('#confirm-cancel').addEventListener('click', () => $('#confirm').close('no'));

$$('.close').forEach((button) => button.addEventListener('click', () => button.closest('dialog').close()));
$('#credential').addEventListener('close', wipeForms);
$('#add').addEventListener('click', () => {
  // 添加按钮只在密钥页存在（添加凭证）。
  if (state.view !== 'vault') return;
  wipeForms();
  setFormError('#secret-error', null);
  resetCredentialForm();
  $('#credential').showModal();
});
// —— Agent 请求录入：下拉数据来自后端校验表，提交走「先验证后入库」。 ——
const PLATFORMS = [
  ['github', '🐙 GitHub'], ['gitlab', '🦊 GitLab'], ['openai', '🤖 OpenAI'],
  ['anthropic', '🟠 Anthropic'], ['deepseek', '🐋 DeepSeek'], ['moonshot', '🌙 Moonshot'],
  ['zhipu', '💡 智谱'], ['qwen', '🧵 通义'], ['doubao', '🌱 豆包'], ['gemini', '✨ Gemini'],
  ['groq', '⚡ Groq'], ['openrouter', '🛣️ OpenRouter'], ['siliconflow', '🌫️ SiliconFlow'],
  ['together', '🧩 Together'], ['fireworks', '🎆 Fireworks'], ['baichuan', '🐴 百川'],
  ['spark', '✨ 讯飞'], ['minimax', '📉 MiniMax'], ['aliyun', '☁️ 阿里云'],
  ['cloudflare', '🧱 Cloudflare'], ['feishu', '🐦 飞书'], ['xiaomi', '🌙 Xiaomi MiMo Token Plan'],
];
let agentRequest = null;

function wireSecretInput(inputSel, toggleSel, metaSel) {
  let revealed = false;
  let lastPasted = false;
  const input = $(inputSel);
  const toggle = $(toggleSel);
  const meta = $(metaSel);

  function render() {
    input.type = revealed ? 'text' : 'password';
    input.classList.toggle('is-revealed', revealed);
    toggle.setAttribute('aria-pressed', String(revealed));
    toggle.textContent = t(revealed ? 'cred.hide' : 'cred.reveal');
    const feedback = formatPasteFeedback(input.value, {
      revealed,
      pasted: lastPasted,
      lang: currentLang(),
    });
    meta.hidden = !feedback.visible;
    meta.textContent = feedback.text;
    meta.dataset.warn = String(feedback.warn);
  }

  toggle.addEventListener('click', () => {
    revealed = !revealed;
    render();
    input.focus();
  });
  input.addEventListener('paste', () => {
    lastPasted = true;
    setTimeout(render, 0);
  });
  input.addEventListener('input', () => {
    if (!input.value) lastPasted = false;
    render();
  });

  return {
    reset() {
      revealed = false;
      lastPasted = false;
      render();
    },
    refresh: render,
  };
}

const manualSecretField = wireSecretInput('#secret-value', '#secret-value-toggle', '#secret-paste-meta');
const requestSecretField = wireSecretInput('#agent-request-value', '#agent-request-toggle', '#agent-request-paste-meta');

function resetCredentialForm() {
  const select = $('#credential-platforms');
  if (!select.options.length) {
    for (const [id, label] of [['apple','Apple'], ['alipay','支付宝'], ['amap','高德地图'], ...PLATFORMS]) {
      const opt = document.createElement('option');
      opt.value = id;
      opt.textContent = label;
      select.appendChild(opt);
    }
  }
  $('#cred-request-note').hidden = true;
  $('#secret-progress').hidden = true;
  $('#secret-progress').textContent = '';
  manualSecretField.reset();
  updateCredentialHint();
  const advanced = $('#credential .cred-advanced');
  if (advanced) advanced.open = false;
}

function updateCredentialHint() {
  const password = $('#credential-type').value === 'Password';
  $('#cred-verify-hint').textContent = t(password ? 'cred.local' : 'cred.value.hint');
  $('label[for="secret-value"]').textContent = t(password ? 'cred.password' : 'cred.value.label');
  $('#secret-form button[type="submit"]').textContent = t(password ? 'cred.savePassword' : 'action.saveCredential');
  $('#secret-value').setAttribute('aria-describedby', 'cred-verify-hint');
}
$('#credential-type').addEventListener('change', updateCredentialHint);
$('#secret-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (busy || state.locked) return;
  const platform = $('#secret-platform').value.trim().toLowerCase();
  const kind = $('#credential-type').value;
  // 名称留空自动填 main —— 用户不必理解"引用名"这个概念，选平台+粘 Key 就能存。
  const name = ($('#secret-name').value.trim().toLowerCase() || (kind === 'Password' ? 'password' : 'main'));
  const account = $('#secret-account').value.trim();
  const alias = $('#secret-alias').value.trim().toLowerCase();
  const value = $('#secret-value').value;
  setFormError('#secret-error', null);
  const platformValid = /^[\p{L}\p{N}][\p{L}\p{N}._-]*$/u.test(platform);
  if (!platformValid || !/^[a-z0-9][a-z0-9._-]*$/.test(name)) {
    const field = $(platformValid ? '#secret-name' : '#secret-platform');
    if (field.closest('details')) field.closest('details').open = true;
    setFormError('#secret-error', 'cred.err.name', undefined, field);
    field.focus();
    return;
  }
  const reference = `secret://${platform}/${name}`;
  try {
    const snapshot = await invoke('snapshot');
    if (state.locked || snapshot.locked) return lockView();
    if (snapshot.secrets.some((s) => s.reference === reference)) {
      const ok = await confirm('confirm.replace.title', 'confirm.replace.copy', 'confirm.replace.label', { ref: reference });
      if (!ok) return;
    }
  } catch { return setFormError('#secret-error', 'cred.err.check'); }
  busy = true;
  const submitBtn = $('#secret-form button[type="submit"]');
  const progress = $('#secret-progress');
  const savingKey = kind === 'Password' ? 'cred.savingLocal' : 'cred.saving';
  submitBtn.disabled = true;
  submitBtn.textContent = t(savingKey);
  progress.textContent = t(savingKey);
  progress.hidden = false;
  try {
    const receipt = await invoke('save_secret_with_meta', {
      reference,
      value,
      kind,
      account: account || null,
      alias: alias || null,
    });
    $('#secret-value').value = '';
    manualSecretField.reset();
    $('#credential').close();
    setStatus('status.credSaved');
    const toastMsg = formatSaveToast(receipt, reference, currentLang());
    const detailMsg = receipt && receipt.message ? `${toastMsg} · ${receipt.message}` : toastMsg;
    notifyToast(detailMsg, { kind: 'success', id: 'cred-save-receipt' });
    await refresh();
  } catch (e) {
    // 透传后端的具体失败原因（如校验端点报错），别只给通用文案让用户猜。
    const detail = typeof e === 'string' ? e : (e && e.message) || '';
    setFormError('#secret-error', detail ? 'err.backend' : 'err.generic', detail ? { detail } : undefined);
  } finally {
    busy = false;
    submitBtn.disabled = false;
    progress.hidden = true;
    progress.textContent = '';
    updateCredentialHint();
  }
});

function setAgentRequestBusy(isBusy, isXiaomi) {
  const submitBtn = $('#agent-request-submit');
  const input = $('#agent-request-value');
  const toggle = $('#agent-request-toggle');
  const discard = $('#agent-request-discard');
  const progress = $('#agent-request-progress');
  input.disabled = isBusy;
  toggle.disabled = isBusy;
  discard.disabled = isBusy;
  submitBtn.disabled = isBusy;
  if (isBusy) {
    const label = t(isXiaomi ? 'req.savingXiaomi' : 'req.saving');
    submitBtn.textContent = label;
    progress.textContent = label;
    progress.hidden = false;
  } else {
    submitBtn.textContent = t(isXiaomi ? 'req.saveXiaomi' : 'req.save');
    progress.hidden = true;
    progress.textContent = '';
  }
}

function showAgentRequestReceipt(request, outcome) {
  $('#agent-request-entry').hidden = true;
  $('#agent-request-receipt').hidden = false;
  $('#agent-request-receipt-title').textContent = t('req.receipt.title');
  $('#agent-request-receipt-verify').textContent = (outcome && outcome.message) || t('status.reqSaved');
  const metaList = $('#agent-request-receipt-meta');
  metaList.replaceChildren();
  const rows = [
    [t('req.receipt.ref'), (outcome && outcome.ref) || `secret://${request.platform}/${request.name}`],
    outcome && outcome.last4 ? [t('req.receipt.tail'), `…${outcome.last4}`] : null,
    outcome && outcome.alias ? [t('req.receipt.alias'), outcome.alias] : null,
  ].filter(Boolean);
  for (const [label, val] of rows) {
    metaList.append(el('dt', null, label), el('dd', null, val));
  }
  $('#agent-request-receipt-foot').textContent = t('req.receipt.foot');
  $('#agent-request-done').focus();
}

function openAgentRequest(request) {
  agentRequest = request;
  const isXiaomiPlan = request.platform === 'xiaomi';
  $('#agent-request-entry').hidden = false;
  $('#agent-request-receipt').hidden = true;
  const targetBar = $('#agent-request-target');
  const chips = [`secret://${request.platform}/${request.name}`];
  if (request.alias) chips.push(`alias: ${request.alias}`);
  if (request.requested_by) chips.push(`by: ${request.requested_by}`);
  targetBar.textContent = chips.join('  ·  ');
  targetBar.hidden = false;
  $('#agent-request-meta').textContent = t(isXiaomiPlan ? 'req.meta.xiaomi' : 'req.meta', {
    platform: request.platform,
    name: request.name,
    who: request.requested_by || 'agent',
  }) + (request.note ? `\n${request.note}` : '');
  $('#agent-request-hint').textContent = t(isXiaomiPlan ? 'req.paste.xiaomi' : 'req.paste.hint');
  $('#agent-request-value').value = '';
  requestSecretField.reset();
  setAgentRequestBusy(false, isXiaomiPlan);
  setFormError('#agent-request-error', null);
  $('#agent-request').showModal();
  $('#agent-request-value').focus();
}
let pendingReqToast = null;
$('#agent-request-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  // 锁定/忙碌时的录入尝试必须给出反馈 —— 静默吞掉会让人以为「存不进去」。
  if (!agentRequest) return;
  if (state.locked) {
    setFormError('#agent-request-error', 'req.err.locked');
    return;
  }
  if (busy) return;
  const value = $('#agent-request-value').value;
  const isXiaomiPlan = agentRequest.platform === 'xiaomi';
  setFormError('#agent-request-error', null);
  busy = true;
  setAgentRequestBusy(true, isXiaomiPlan);
  const currentReq = agentRequest;
  try {
    const outcome = await invoke('fulfill_request', { id: currentReq.id, value });
    $('#agent-request-value').value = '';
    requestSecretField.reset();
    setStatus('status.reqSaved');
    showAgentRequestReceipt(currentReq, outcome);
    pendingReqToast = formatSaveToast(outcome, `secret://${currentReq.platform}/${currentReq.name}`, currentLang());
    agentRequest = null;
    await refresh();
  } catch (e) {
    // 透传后端校验失败的具体原因；请求仍在待处理，值保留在框里供点击「显示原文」核对重试。
    const detail = typeof e === 'string' ? e : (e && e.message) || '';
    setFormError('#agent-request-error', detail ? 'err.backend' : 'req.err.invalid', detail ? { detail } : undefined);
    notifyToast(detail || t('req.err.invalid'), { kind: 'error', id: 'req-save-error' });
  } finally {
    busy = false;
    setAgentRequestBusy(false, isXiaomiPlan);
  }
});
$('#agent-request-done').addEventListener('click', () => {
  $('#agent-request').close();
});
$('#agent-request-discard').addEventListener('click', async () => {
  if (!agentRequest) return;
  const id = agentRequest.id;
  try { await invoke('discard_request', { id }); } catch {}
  $('#agent-request').close();
  agentRequest = null;
});
$('#agent-request').addEventListener('close', () => {
  agentRequest = null;
  $('#agent-request-value').value = '';
  requestSecretField.reset();
  if (pendingReqToast) {
    const msg = pendingReqToast;
    pendingReqToast = null;
    notifyToast(msg, { kind: 'success', id: 'req-save-receipt' });
  }
});
$('#credential').addEventListener('close', () => {
  $('#secret-value').value = '';
  manualSecretField.reset();
});
// 录入框里的键盘输入计入「活动」，但保留后端 5 分钟空闲锁。
// 如果用户暂停过久，锁定会关闭弹窗并清除未保存内容；待请求保持在 inbox，
// 解锁后上面的轮询会重新打开，用户可再次粘贴，不能静默丢掉请求。
$('#agent-request-value').addEventListener('input', () => {
  if (state.locked || !desktop) return;
  invoke('touch_activity').catch(() => {});
});

// Agent 通过 `ky request declare --open` 唤起 Ky.app 时，后端把 id 转成事件。
// 锁定时先记下，解锁后兜底弹出 —— 不能因为“当时锁着”就丢掉 Agent 的请求。
// 事件可能在监听器就绪前发出（冷启动只发一次），所以再加轮询兜底：
// 每 5 秒查一次 inbox，发现 pending 请求且弹窗没开就补弹。
let pendingRequestId = null;
function tryOpenAgentRequest() {
  if (!pendingRequestId || state.locked) return;
  const id = pendingRequestId;
  invoke('pending_requests')
    .then((items) => {
      const hit = items.find((r) => r.id === id);
      if (hit && !$('#agent-request').open) openAgentRequest(hit);
    })
    .catch(() => {})
    .finally(() => { pendingRequestId = null; });
}
if (desktop) {
  listen('request-credential', (event) => {
    const id = typeof event.payload === 'string' ? event.payload : event.payload?.id;
    if (!id) return;
    pendingRequestId = id;
    tryOpenAgentRequest();
  });
  // 用户点"更新"后的下载/安装进度显示到状态条。
  listen('update-progress', (event) => {
    const { phase, version, downloaded, total } = event.payload || {};
    if (!installing || version !== availableUpdate?.version) return;
    if (phase === 'downloading') {
      progress = total > 0 ? Math.min(100, Math.floor(downloaded / total * 100)) : null;
    } else {
      checkMessage = phase === 'installed' ? 'about.restarting' : 'about.installing';
      if (phase === 'installed') writePref('ky.installedVersion', version);
    }
    paintUpdate();
  });
  // 无条件兜底：直接问后端要 inbox 里的 pending 请求并弹框。
  // 不依赖事件、不依赖 pendingRequestId —— 事件在冷启动时可能早于监听器
  // 就发出去（single-instance 只转一次 argv），而 pendingRequestId 只在
  // 事件路径里赋值。两条路都断时，请求会一直 pending 却没人看见。
  async function openFirstPendingRequest() {
    if (state.locked || $('#agent-request').open) return;
    try {
      const items = await invoke('pending_requests');
      if (!Array.isArray(items) || items.length === 0) return;
      const hit = items[0];
      if (hit && !$('#agent-request').open) openAgentRequest(hit);
    } catch (e) {
      // 静默吞掉会让「请求 pending 但没人看见」变得无法排查 —— 至少留个状态。
      setStatus('status.reqPending');
    }
  }
  openFirstPendingRequest();
  // 窗口被 `open -a Ky.app` 切到前台时立即查 inbox，不必等 5 秒轮询。
  window.addEventListener('focus', () => { openFirstPendingRequest(); });
  // 事件丢失兜底：轮询拿到 pending 请求就补弹（幂等 —— 弹窗开着就不重复开）。
  setInterval(async () => {
    if (state.locked || $('#agent-request').open || pendingRequestId) return;
    try {
      const items = await invoke('pending_requests');
      const open = items.find((r) => !$('#agent-request').open);
      if (open) openAgentRequest(open);
    } catch {}
  }, 5000);
}

$('#detail').addEventListener('click', async (e) => {
  const command = e.target.closest('[data-action]')?.dataset.action;
  if (!command) return;
  if (command === 'close-detail') return closeDetail();
  const entry = state.entry;
  if (!entry || state.locked) return;
  const { id, reference } = entry;
  if (command === 'reveal-entry') {
    revealEntry(entry);
    const btn = e.target.closest('[data-action]');
    if (btn) btn.remove();
    return;
  }
  if (command === 'copy-entry') return action('copy_entry', { id }, 'status.entryCopied');
  if (command === 'copy-reference') return action('copy_reference', { reference }, 'status.refCopied');
  if (command === 'show-secret') {
    try { await invoke('show_secret', { reference }); } catch { setError('err.generic'); }
    return;
  }
  if (command === 'rotate-secret') {
    $('#secret-form').reset();
    setFormError('#secret-error', null);
    resetCredentialForm();
    const parts = (reference || '').replace(/^secret:\/\//, '').split('/');
    $('#secret-platform').value = entry.platform || parts[0] || '';
    $('#secret-name').value = entry.name || parts.slice(1).join('/') || 'main';
    $('#credential-type').value = entry.kind === 'Password' ? 'Password' : 'API Key';
    $('#secret-account').value = entry.account || '';
    $('#secret-alias').value = (entry.aliases && entry.aliases[0]) || '';
    updateCredentialHint();
    const note = $('#cred-request-note');
    note.textContent = t('cred.rotateNote', { ref: reference });
    note.hidden = false;
    $('#credential').showModal();
    $('#secret-value').focus();
    return;
  }
  // Copy is an explicit click with the 30 s auto-clear; no extra confirmation.
  if (command === 'copy-secret') await action('copy_secret', { reference }, 'status.secretCopied');
  if (command === 'delete-secret' && await confirm('confirm.deleteSecret.title', 'confirm.deleteSecret.copy', 'confirm.deleteSecret.label', { ref: reference })) {
    await action('delete_secret', { reference }, 'status.secretDeleted');
  }
  if (command === 'delete-entry' && await confirm('confirm.deleteEntry.title', 'confirm.deleteEntry.copy', 'confirm.deleteEntry.label')) {
    await action('delete_entry', { id }, 'status.entryDeleted');
  }
});
async function navigate(view) {
  if (state.locked || state.view === view) return;
  if (workspaceViews.has(state.view) && !(await canLeaveWorkspace())) return;
  if (state.locked) return;
  closeWorkspace();
  clearAccount();
  clearAiBilling();
  clearHome();
  clearPrivacy();
  setView(view);
  if (view === 'privacy') showPrivacy();
  if (view === 'home') renderHome(state.snapshot);
  if (view === 'ai-billing') renderAiBilling(false);
  if (view === 'agents') renderAgents();
  if (view === 'account') renderAccount();
  if (workspaceViews.has(view)) await openWorkspace(view);
}
$$('.nav-item').forEach(button => button.addEventListener('click', () => navigate(button.dataset.view)));
window.addEventListener('ky-navigate', event => {
  const view = event.detail?.view;
  if ($$('.nav-item').some(button => button.dataset.view === view)) navigate(view);
});
// 剪贴板密钥提醒的「存入密钥」：复用添加凭证表单，值由后端从这条历史里取出预填。
window.addEventListener('ky-stash-secret', async (event) => {
  if (busy || state.locked) return;
  let candidate;
  try { candidate = await invoke('secret_candidate', { id: event.detail?.id }); }
  catch { return setError('err.generic'); }
  if (state.locked) return;
  wipeForms();
  setFormError('#secret-error', null);
  resetCredentialForm();
  $('#credential-type').value = candidate.kind === 'Password' ? 'Password' : 'API Key';
  updateCredentialHint();
  $('#secret-platform').value = candidate.platform || '';
  $('#secret-value').value = candidate.value;
  const note = $('#cred-request-note');
  note.textContent = t('cred.stashNote');
  note.hidden = false;
  $('#credential').showModal();
  $(candidate.platform ? '#secret-value' : '#secret-platform').focus();
});

let captureOpen = false;
let captureBusy = false;
function showCapture(enabled) {
  captureOpen = enabled;
  $('#capture-stop').hidden = !enabled;
  $('#capture-toggle').textContent = t(enabled ? 'capture.end' : 'capture.start');
}
async function toggleCapture() {
  if (captureBusy || $('#confirm').open || (installing && !captureOpen)) return;
  captureBusy = true;
  try {
    if (!captureOpen && !await confirm('capture.title', 'capture.warning', 'capture.start')) return;
    const enabled = !captureOpen;
    await invoke('set_capture_window', {enabled});
    showCapture(enabled);
  } catch {
    if ($('#about-dialog').open) $('#update-status').textContent = t('capture.failed');
    else setError('capture.failed');
  } finally { captureBusy = false; }
}
$('#capture-toggle').onclick = $('#capture-stop').onclick = toggleCapture;
if (desktop) listen('capture-ended', () => showCapture(false));
document.addEventListener('keydown', e => {
  if (e.metaKey && e.shiftKey && !e.altKey && !e.ctrlKey && e.code === 'KeyS' && !isComposing(e)) {
    e.preventDefault();
    if (!e.repeat) toggleCapture();
  }
});

// ---- 版本与更新日志（关于对话框）----
let availableUpdate = null;
const resumeCheckIntervalMs = 15 * 60 * 1000;
let lastCheckAt = -Infinity;
let checking = false;
let confirmingInstall = false;
let checkMessage = '';
let installing = false;
let progress = null;

function paintUpdate() {
  const availableVersion = availableUpdate?.version;
  const notice = $('#update-notice');
  notice.hidden = !availableVersion;
  notice.textContent = availableVersion ? t('about.previewAction', {version:availableVersion}) : '';
  const dot = $('#update-dot');
  dot.hidden = !availableVersion;
  if (availableVersion) $('#about').setAttribute('aria-describedby', 'update-dot');
  else $('#about').removeAttribute('aria-describedby');
  $('#update-detail').hidden = !availableVersion;
  $('#release-title').hidden = Boolean(availableVersion);
  $('.current-notes').hidden = Boolean(availableVersion);
  $('#update-available-text').hidden = !availableVersion;
  $('#check-update').hidden = Boolean(availableVersion);
  $('#update-later').hidden = !availableVersion || installing;
  $('#do-update').hidden = !availableVersion || installing;
  $('#update-available-text').textContent = availableVersion
    ? t('about.newAvailable', {version:availableVersion}) : '';
  $('#update-notes').textContent = releaseText(availableUpdate?.notes) || t('about.noDetail');
  const meter = $('#update-progress');
  meter.hidden = !installing || checkMessage !== 'about.downloading';
  if (progress === null) meter.removeAttribute('value');
  else meter.value = progress;
  $('#check-update').disabled = installing || checking || confirmingInstall;
  $('#about-dialog .close').disabled = installing;
  $('#do-update').disabled = installing || checking || confirmingInstall;
  const percent = !meter.hidden && progress !== null ? ' ' + progress + '%' : '';
  $('#update-status').textContent = checkMessage ? t(checkMessage) + percent : '';
}

function releaseText(body) {
  return (body || '').replace(/!\[[^\]]*\]\([^\n]*?\)/g,'')
    .replace(/\[([^\]]+)\]\([^\n]*?\)/g,'$1').replace(/^#{1,6}\s+/gm,'').replace(/\*\*|`/g,'').trim();
}

$('#release-history-link').onclick = async event => {
  if (!desktop) return;
  event.preventDefault();
  try { await invoke('plugin:opener|open_url', {url:event.currentTarget.href}); }
  catch { $('#update-status').textContent = t('about.linkFailed'); }
};
$('#about-dialog').addEventListener('cancel', event => { if (installing) event.preventDefault(); });
$('#update-notice').onclick = $('#about').onclick = () => {
  paintUpdate();
  $('#about-dialog').showModal();
};

async function checkUpdate(manual) {
  if (checking || installing || confirmingInstall) return;
  const now = performance.now();
  if (!manual && now - lastCheckAt < resumeCheckIntervalMs) return;
  lastCheckAt = now;
  checking = true;
  if (manual) checkMessage = 'about.checking';
  paintUpdate();
  try {
    const result = await invoke('check_update');
    if (result !== null && !result?.version) throw new Error('invalid_update');
    availableUpdate = result;
    checkMessage = result ? '' : (manual ? 'about.upToDate' : '');
  } catch {
    if (manual || $('#about-dialog').open) checkMessage = 'about.checkFailed';
  } finally {
    checking = false;
    paintUpdate();
  }
}
$('#update-later').onclick = () => $('#about-dialog').close();
$('#check-update').onclick = () => checkUpdate(true);
$('#do-update').addEventListener('click', async () => {
  if (checking || confirmingInstall || installing || !availableUpdate) return;
  if (workspaceHasPendingWork()) {
    checkMessage = 'about.unsaved';
    return paintUpdate();
  }
  const target = availableUpdate.version;
  confirmingInstall = true;
  paintUpdate();
  const confirmed = await confirm('about.restart','about.restartHint','about.restart');
  confirmingInstall = false;
  if (!confirmed) return paintUpdate();
  if (workspaceHasPendingWork()) {
    checkMessage = 'about.unsaved';
    return paintUpdate();
  }
  installing = true;
  progress = null;
  checkMessage = 'about.downloading';
  paintUpdate();
  try {
    await invoke('install_update', {expectedVersion:target});
  } catch (error) {
    installing = false;
    checkMessage = 'about.updateFailed';
    if (String(error) === 'version_changed') {
      availableUpdate = null;
      checkMessage = 'about.changed';
    }
    paintUpdate();
  }
});
function filterCollection() {
  state.filter = $('#search').value;
  renderList();
  if (state.selectedId && !$$('.entry').some(row => row.dataset.entryKey === state.selectedId)) closeDetail();
}
$('#search').addEventListener('input', filterCollection);
window.addEventListener('ky-copy-secret', event => {
  const reference = event.detail?.reference;
  if (reference) action('copy_secret', { reference }, 'status.secretCopied');
});
$('#capture').addEventListener('click', async () => {
  captureErrorShown = false;
  const ok = await action('capture_clipboard', {}, 'status.captured');
  if (!ok && !captureErrorShown) setError('err.generic');
});
$('#monitoring').addEventListener('change', async (e) => {
  const input = e.target;
  input.disabled = true;
  await action('set_monitoring', { enabled: input.checked }, input.checked ? 'status.monitorOn' : 'status.monitorOff');
  input.checked = Boolean(state.snapshot?.monitoring);
  input.disabled = false;
});
$('#guard-clear').addEventListener('change', async (e) => {
  const input = e.target;
  input.disabled = true;
  try { input.checked = await invoke('set_guard_clear', { enabled: input.checked }); }
  catch { input.checked = !input.checked; setError('err.generic'); }
  finally { input.disabled = false; }
});
$('#telemetry').addEventListener('change', async (e) => {
  const input = e.target;
  input.disabled = true;
  try { input.checked = await invoke('set_telemetry', { enabled: input.checked }); }
  catch { input.checked = !input.checked; setError('err.generic'); }
  finally { input.disabled = false; }
});
$('#clear').addEventListener('click', async () => {
  if (await confirm('confirm.clear.title', 'confirm.clear.copy', 'confirm.clear.label')) {
    await action('clear_history', {}, 'status.historyCleared');
  }
});
// Collapsible toolbar (chrome, not content).
$('#collapse-toolbar').addEventListener('click', () => {
  const collapsed = $('main').classList.toggle('collapsed');
  const button = $('#collapse-toolbar');
  button.setAttribute('aria-expanded', String(!collapsed));
  button.dataset.i18nAria = collapsed ? 'toolbar.expand' : 'toolbar.collapse';
  button.setAttribute('aria-label', t(collapsed ? 'toolbar.expand' : 'toolbar.collapse'));
  writePref('ky.toolbarCollapsed', collapsed ? '1' : '0');
});

// Language switch: mirror to localStorage + backend (set_ui_language), then
// re-render every dynamic string in the new language.
$('#language').addEventListener('change', (e) => {
  applyLanguage(e.target.value);
});

onLanguageChanged(() => {
  relocalizeDynamic();
  showCapture(captureOpen);
  if (state.view === 'privacy') showPrivacy();
  paintUpdate();
  if ($('#credential').open) updateCredentialHint();
  $('#collapse-toolbar').setAttribute(
    'aria-label',
    t($('main').classList.contains('collapsed') ? 'toolbar.expand' : 'toolbar.collapse')
  );
});

document.addEventListener('keydown', (e) => {
  if (isComposing(e)) return;
  if (e.key.toLowerCase() === 'f' && e.metaKey !== e.ctrlKey && !e.shiftKey && !e.altKey
      && !e.defaultPrevented && !state.locked && !document.querySelector('dialog[open]')) {
    const input = state.view === 'privacy' ? $('#privacy-search') : workspaceViews.has(state.view) ? $('#workspace input[type=search]') : $('#search');
    if (input && !input.matches(':disabled, [readonly]') && !input.closest('[hidden], [inert]')
        && input.getClientRects().length && getComputedStyle(input).visibility === 'visible') {
      input.focus();
      if (document.activeElement === input) {
        input.select();
        e.preventDefault();
      }
    }
  }
  if (e.key === 'Escape' && !document.querySelector('dialog[open]')) {
    if (state.selectedId) closeDetail();
    else if (e.target === document.body || !e.target.matches('input, textarea, select')) leavePlatform();
  }
});

// Init language: localStorage mirror first (instant paint), backend snapshot
// is the source of truth and reconciles right after (set_ui_language).
applyLanguage(readPref(LANG_KEY, null) || 'zh-CN', { persist: true, notifyBackend: false });
if (readPref('ky.toolbarCollapsed', '0') === '1') {
  $('main').classList.add('collapsed');
  $('#collapse-toolbar').setAttribute('aria-expanded', 'false');
}
initPrivacy(refresh);
setView('vault');

if (desktop) {
  const checkOnResume = () => { if (!document.hidden) void checkUpdate(false); };
  window.addEventListener('focus', checkOnResume);
  document.addEventListener('visibilitychange', checkOnResume);
  listen('tauri://focus', checkOnResume).catch(() => {});
  void checkUpdate(false);
  const installed = readPref('ky.installedVersion', '');
  if (installed && 'v' + installed === $('#about-version').textContent) {
    const { notifyToast } = await import('./toast.js');
    notifyToast(() => t('about.arrived',{version:installed}), {id:'updated'});
    writePref('ky.installedVersion', '');
  }
  let lastTouch = 0;
  const touchActivity = () => {
    if (state.locked) return;
    const now = Date.now();
    if (now - lastTouch < 15000) return;
    lastTouch = now;
    invoke('touch_activity', {}).catch(() => {});
  };
  document.addEventListener('keydown', touchActivity);
  document.addEventListener('pointerdown', touchActivity);
  Promise.all([
    listen('history-changed', () => { if (!document.hidden) refresh(); }),
    listen('app-locked', lockView),
    // The lookup panel unlocked the session; drop the cover here too.
    listen('app-unlocked', async () => {
      if (!state.locked) return;
      state.locked = false;
      await refresh();
    }),
    // "Show" in the lookup panel opens the credential here before the native sheet appears.
    listen('focus-credential', async event => {
      if (typeof event.payload !== 'string' || state.locked) return;
      await navigate('vault');
      await refresh();
      selectCredential(event.payload);
    }),
    listen('capture-error', () => {
      // Show a real error instead of silently pretending the capture worked.
      // The backend pauses monitoring when this fires.
      captureErrorShown = true;
      refresh().then(() => setError('err.capture'));
    })
  ]).catch(() => setError('err.live'));
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !state.locked) refresh(); });
  initCommandPalette({
    isLocked: () => state.locked,
    getActions: () => {
      const navActions = $$('.nav-item[data-view]:not([hidden])').map((btn) => ({
        label: btn.textContent.trim() || btn.dataset.view,
        group: '导航',
        keywords: btn.dataset.view,
        run: () => btn.click(),
      }));
      const themeActions = [
        ['system', '主题：跟随系统'],
        ['light', '主题：浅色'],
        ['dark', '主题：深色'],
      ].map(([value, label]) => ({
        label,
        group: '外观',
        keywords: `theme ${value}`,
        run: () => {
          const radio = $(`input[name="appearance"][value="${value}"]`);
          if (radio) {
            radio.checked = true;
            radio.dispatchEvent(new Event('change', { bubbles: true }));
          }
        },
      }));
      return [
        ...navActions,
        { label: $('#add')?.textContent.trim() || '新建', group: '操作', shortcut: '⌘N', run: () => $('#add')?.click() },
        { label: '搜索当前列表', group: '操作', shortcut: '⌘F', run: () => (state.view === 'privacy' ? $('#privacy-search') : workspaceViews.has(state.view) ? $('#workspace input[type=search]') : $('#search'))?.focus() },
        { label: $('#about')?.textContent.trim() || '关于 / 检查更新', group: '操作', run: () => $('#about')?.click() },
        ...themeActions,
      ];
    },
  });
  refresh().then(async () => {
    if (state.locked) return;
    const snapshot = await invoke('snapshot').catch(() => null);
    if (snapshot && snapshot.lang) syncLanguageFromSnapshot(snapshot);
  });

  const pfDialog = $('#product-feedback-dialog');
  const pfForm = $('#product-feedback-form');
  const pfStatus = $('#pf-status');
  $('#open-product-feedback')?.addEventListener('click', () => {
    if (pfStatus) {
      pfStatus.hidden = true;
      pfStatus.textContent = '';
      pfStatus.classList.remove('error');
    }
    pfDialog?.show();
    $('#pf-title')?.focus();
  });
  pfDialog?.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') pfDialog.close();
  });
  pfDialog?.querySelectorAll('.close').forEach((btn) => btn.addEventListener('click', () => pfDialog.close()));
  pfForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const rawTitle = ($('#pf-title')?.value || '').trim();
    const rawBody = ($('#pf-body')?.value || '').trim();
    if (!rawTitle || !rawBody) {
      if (pfStatus) {
        pfStatus.hidden = false;
        pfStatus.classList.add('error');
        pfStatus.textContent = t('feedback.required');
      }
      return;
    }
    const submitBtn = $('#pf-submit');
    if (submitBtn) submitBtn.disabled = true;
    if (pfStatus) {
      pfStatus.hidden = false;
      pfStatus.classList.remove('error');
      pfStatus.textContent = t('feedback.submitting');
    }
    const traceId = `KY-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
    const envNote = [
      `Trace ID: ${traceId}`,
      `环境: ${navigator.platform || 'unknown'} / ${navigator.language || ''}`,
      `窗口: ${window.innerWidth}x${window.innerHeight}`,
    ].join('\n');
    try {
      const res = await invoke('submit_product_feedback', {
        kind: $('#pf-kind')?.value || 'request',
        title: rawTitle,
        body: `${rawBody}\n\n--- 环境诊断 ---\n${envNote}`,
        contact: $('#pf-contact')?.value || null,
      });
      const seq = res?.item?.seq ?? res?.seq;
      const receipt = res?.receipt_token;
      if (seq && receipt) {
        try {
          const saved = JSON.parse(localStorage.getItem('ky_product_feedback_receipts') || '[]');
          saved.unshift({ seq, receipt_token: receipt, title: rawTitle, createdAt: new Date().toISOString() });
          localStorage.setItem('ky_product_feedback_receipts', JSON.stringify(saved.slice(0, 20)));
        } catch {
          /* Local receipt caching must never override a successful submission. */
        }
      }
      if (pfStatus) {
        pfStatus.classList.remove('error');
        pfStatus.textContent = seq ? t('feedback.sentWithSeq', { seq }) : t('feedback.sent');
      }
      pfForm.reset();
    } catch (err) {
      if (pfStatus) {
        pfStatus.classList.add('error');
        pfStatus.textContent = t('feedback.failed', { err: String(err) });
      }
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });
} else {
  renderNoBridge();
  setStatus('status.openKy');
  $$('button:not(.nav-item), #monitoring, #guard-clear, #telemetry, #language').forEach((node) => { node.disabled = true; });
}
