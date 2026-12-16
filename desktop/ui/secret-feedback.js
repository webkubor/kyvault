// Pure formatting helpers for secret paste feedback & save receipts.
// Kept DOM-free so desktop/scripts/test-vault.mjs can verify every edge case directly.

/**
 * Inspect a pasted/typed secret string without exposing the full secret when masked.
 * Returns { empty, rawLength, trimmedLength, hasOuterWhitespace, hasMultiline, preview }.
 */
export function inspectSecretInput(raw) {
  const text = typeof raw === 'string' ? raw : '';
  const trimmed = text.trim();
  const rawLength = [...text].length;
  const trimmedLength = [...trimmed].length;
  const hasOuterWhitespace = text.length !== trimmed.length;
  const hasMultiline = /[\r\n]/.test(trimmed);

  let preview = '';
  if (trimmedLength >= 12) {
    const chars = [...trimmed];
    preview = `${chars.slice(0, 4).join('')}…${chars.slice(-4).join('')}`;
  } else if (trimmedLength >= 6) {
    const chars = [...trimmed];
    preview = `${chars.slice(0, 2).join('')}…${chars.slice(-2).join('')}`;
  }

  return {
    empty: trimmedLength === 0,
    rawLength,
    trimmedLength,
    hasOuterWhitespace,
    hasMultiline,
    preview,
  };
}

/**
 * Build a concise, user-facing paste feedback line.
 */
export function formatPasteFeedback(raw, { revealed = false, pasted = false, lang = 'zh-CN' } = {}) {
  const info = inspectSecretInput(raw);
  if (info.empty) return { visible: false, text: '', warn: false };

  const en = lang === 'en';
  const verb = pasted
    ? (en ? 'Pasted' : '已粘贴')
    : (en ? 'Entered' : '已输入');
  const parts = [en ? `${verb} ${info.trimmedLength} chars` : `${verb} ${info.trimmedLength} 字符`];

  if (revealed) {
    parts.push(en ? 'plaintext visible — verify before saving' : '原文已显示，可直接逐字核对');
  } else if (info.preview) {
    parts.push(en ? `preview ${info.preview} · click Reveal to compare` : `首尾 ${info.preview} · 可点「显示原文」核对`);
  } else {
    parts.push(en ? 'click Reveal to verify' : '可点「显示原文」核对');
  }

  if (info.hasOuterWhitespace) {
    parts.push(en ? 'outer spaces/newlines will be trimmed' : '检测到首尾空白/换行，保存时自动去除');
  }
  if (info.hasMultiline) {
    parts.push(en ? 'contains line breaks' : '包含内部换行，请核对原文');
  }

  return {
    visible: true,
    text: parts.join(' · '),
    warn: info.hasOuterWhitespace || info.hasMultiline,
  };
}

/**
 * Build a truthful save-confirmation toast message from backend receipt/outcome.
 */
export function formatSaveToast(outcome, fallbackRef, lang = 'zh-CN') {
  const en = lang === 'en';
  const ref = (outcome && (outcome.ref || outcome.reference)) || fallbackRef || '';
  const last4 = outcome && outcome.last4 ? ` (…${outcome.last4})` : '';
  const status = outcome && outcome.status ? String(outcome.status) : '';
  const isVerified = status === 'valid';

  if (en) {
    const lead = isVerified ? 'Verified & saved' : 'Saved to vault';
    return ref ? `${lead}: ${ref}${last4}` : lead;
  }
  const lead = isVerified ? '校验通过并已存入' : '已加密存入保险库';
  return ref ? `${lead}：${ref}${last4}` : lead;
}
