import { invoke } from './core.js';
import { notifyToast } from './toast.js';

const LAST_PROV_KEY = 'ky_aib_last_provider';
const LAST_CUR_KEY = 'ky_aib_last_currency';
const QUICK_PROVIDERS = [
  ['OpenAI', 'USD'],
  ['Claude', 'USD'],
  ['Gemini', 'USD'],
  ['DeepSeek', 'CNY'],
  ['Cursor', 'USD'],
];

let currentData = null;
let probing = false;
let tokenFilter = 'all';

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function fmtMoney(amount, currency) {
  const num = Number(amount || 0).toFixed(2);
  return currency === 'USD' ? `$${num}` : `¥${num}`;
}

function fmtRelativeTime(sec) {
  if (!sec) return '';
  const diff = Math.max(0, Math.floor(Date.now() / 1000) - Number(sec));
  if (diff < 60) return '刚刚';
  if (diff < 3600) return `${Math.floor(diff / 60)} 分钟前`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} 小时前`;
  return `${Math.floor(diff / 86400)} 天前`;
}

function recomputeSummary(data) {
  const bills = data.bills || [];
  let total_cny = 0;
  let total_usd = 0;
  const by_provider = {};
  for (const b of bills) {
    const amt = Number(b.amount) || 0;
    if (b.currency === 'USD') total_usd += amt;
    else total_cny += amt;
    by_provider[b.provider] = (by_provider[b.provider] || 0) + amt;
  }
  data.summary = {
    token_count: (data.tokens || []).length,
    total_cny,
    total_usd,
    by_provider,
  };
}

function tokenCategory(tok) {
  const st = tok.probe?.status;
  if (st === 'live' || st === 'valid') return 'ok';
  if (st === 'invalid' || st === 'error') return 'bad';
  return 'idle';
}

export function clearAiBilling() {
  const root = document.getElementById('ai-billing');
  if (root) root.replaceChildren();
}

export async function renderAiBilling(probe = false) {
  const root = document.getElementById('ai-billing');
  if (!root) return;
  if (probe) probing = true;
  paint(root);
  try {
    currentData = await invoke('ai_billing_overview', { probe });
  } catch (err) {
    if (!currentData) {
      root.replaceChildren(el('p', 'error', String(err)));
    } else {
      notifyToast(`刷新失败: ${err}`, { kind: 'error' });
    }
    probing = false;
    return;
  }
  probing = false;
  paint(root);
}

function paint(root) {
  root.replaceChildren();
  const data = currentData || { tokens: [], bills: [], summary: { token_count: 0, total_cny: 0, total_usd: 0, by_provider: {} } };
  const s = data.summary || {};
  const tokens = data.tokens || [];
  const okCount = tokens.filter((t) => tokenCategory(t) === 'ok').length;
  const badCount = tokens.filter((t) => tokenCategory(t) === 'bad').length;
  const idleCount = tokens.length - okCount - badCount;

  const head = el('div', 'aib-head');
  const titleWrap = el('div', 'aib-head-title');
  titleWrap.append(
    el('strong', '', 'AI 账单与 Token 额度'),
    el('span', 'aib-head-sub', probing ? '正在并发探测各平台余额与有效性…' : `本地加密账本 · ${tokens.length} 个 AI 密钥`)
  );
  const actions = el('div', 'aib-head-actions');
  const probeBtn = el('button', 'primary', probing ? '探测中…' : '刷新实时余额');
  probeBtn.type = 'button';
  probeBtn.disabled = probing;
  probeBtn.addEventListener('click', () => renderAiBilling(true));
  actions.append(probeBtn);
  head.append(titleWrap, actions);
  root.append(head);

  if (probing) {
    const prog = el('div', 'aib-progress');
    prog.append(el('div', 'aib-progress-bar'));
    root.append(prog);
  }

  const kpis = el('div', 'aib-kpis');
  const cards = [
    ['AI Token 密钥', String(s.token_count ?? 0), tokens.length ? `有效 ${okCount} · 异常 ${badCount}` : '暂无密钥'],
    ['CNY 账单合计', fmtMoney(s.total_cny, 'CNY'), `${(data.bills || []).filter((b) => b.currency !== 'USD').length} 笔人民币账单`],
    ['USD 账单合计', fmtMoney(s.total_usd, 'USD'), `${(data.bills || []).filter((b) => b.currency === 'USD').length} 笔美元账单`],
  ];
  for (const [label, val, sub] of cards) {
    const kpi = el('div', 'aib-kpi');
    kpi.append(el('span', 'aib-kpi-label', label), el('span', 'aib-kpi-val', val), el('span', 'aib-kpi-sub', sub));
    kpis.append(kpi);
  }
  root.append(kpis);

  const byProv = Object.entries(s.by_provider || {}).sort((a, b) => b[1] - a[1]);
  if (byProv.length) {
    const chartPanel = el('section', 'aib-panel');
    const ph = el('div', 'aib-panel-head');
    ph.append(el('h3', '', '平台花费分布'));
    chartPanel.append(ph);
    const totalAll = byProv.reduce((acc, [, v]) => acc + (Number(v) || 0), 0) || 1;
    const maxVal = Math.max(...byProv.map(([, v]) => Number(v) || 0), 1);
    const bars = el('div', 'aib-bars');
    for (const [prov, val] of byProv) {
      const row = el('div', 'aib-bar-row');
      const track = el('div', 'aib-bar-track');
      const fill = el('div', 'aib-bar-fill');
      fill.style.width = `${Math.max(4, Math.round((Number(val) / maxVal) * 100))}%`;
      track.append(fill);
      const pct = Math.round((Number(val) / totalAll) * 100);
      row.append(el('span', '', prov), track, el('strong', 'aib-bar-val', `${pct}% · ${Number(val).toFixed(2)}`));
      bars.append(row);
    }
    chartPanel.append(bars);
    root.append(chartPanel);
  }

  const tokPanel = el('section', 'aib-panel');
  const th = el('div', 'aib-panel-head');
  th.append(el('h3', '', `AI Token (${tokens.length})`));
  const filters = el('div', 'aib-filters');
  const filterDefs = [
    ['all', `全部 ${tokens.length}`],
    ['ok', `有效 ${okCount}`],
    ['bad', `异常 ${badCount}`],
    ['idle', `未探测 ${idleCount}`],
  ];
  for (const [key, label] of filterDefs) {
    const chip = el('button', `aib-chip${tokenFilter === key ? ' active' : ''}`, label);
    chip.type = 'button';
    chip.addEventListener('click', () => {
      tokenFilter = key;
      paint(root);
    });
    filters.append(chip);
  }
  th.append(filters);
  tokPanel.append(th);

  const visibleTokens = tokenFilter === 'all' ? tokens : tokens.filter((t) => tokenCategory(t) === tokenFilter);
  const tokGrid = el('div', 'aib-tokens');
  for (const tok of visibleTokens) {
    const card = el('div', 'aib-token');
    const top = el('div', 'aib-token-top');
    top.append(el('span', '', `${tok.platform} · ${tok.name}`));
    const p = tok.probe || {};
    let pillText = '未探测';
    let pillCls = 'aib-pill';
    if (probing) {
      pillText = '探测中…';
      pillCls += ' probing';
    } else if (p.status === 'live' && p.balance !== undefined && p.balance !== null) {
      pillText = fmtMoney(p.balance, p.currency || 'CNY');
      pillCls += ' live';
    } else if (p.status === 'valid') {
      pillText = '有效';
      pillCls += ' live';
    } else if (p.status === 'invalid') {
      pillText = '已失效';
      pillCls += ' error';
    } else if (p.status === 'error') {
      pillText = '网络异常';
      pillCls += ' error';
    }
    top.append(el('span', pillCls, pillText));

    const foot = el('div', 'aib-token-foot');
    const rel = fmtRelativeTime(p.checked_at);
    const checkedLabel = rel ? ` · ${rel}` : '';
    foot.append(el('span', 'aib-token-ref', `${tok.masked}${checkedLabel}`));
    const copyBtn = el('button', 'aib-copy-btn', '复制引用');
    copyBtn.type = 'button';
    copyBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(tok.reference);
        copyBtn.textContent = '已复制';
        notifyToast(`已复制 ${tok.reference}`, { kind: 'success', id: 'aib-copy' });
        setTimeout(() => { if (copyBtn.isConnected) copyBtn.textContent = '复制引用'; }, 1400);
      } catch {
        notifyToast('复制失败', { kind: 'error' });
      }
    });
    foot.append(copyBtn);
    card.append(top, foot);
    if (p.limit && p.used !== undefined) {
      const pct = Math.min(100, Math.round((Number(p.used) / Number(p.limit)) * 100));
      const track = el('div', 'aib-bar-track');
      const fill = el('div', 'aib-bar-fill');
      fill.style.width = `${pct}%`;
      track.append(fill);
      card.append(track);
    }
    tokGrid.append(card);
  }
  if (!visibleTokens.length) {
    tokGrid.append(el('span', 'hint', tokens.length ? '当前筛选下没有匹配的 Token' : '密钥库内暂无 AI 平台 Token，可在密钥库新增后自动识别'));
  }
  tokPanel.append(tokGrid);
  root.append(tokPanel);

  const billPanel = el('section', 'aib-panel');
  const bh = el('div', 'aib-panel-head');
  bh.append(el('h3', '', `账单明细 (${(data.bills || []).length})`));
  const quickChips = el('div', 'aib-filters');
  const provIn = el('input', 'ky-control');
  provIn.placeholder = '平台 (如 Google / Claude)';
  provIn.required = true;
  provIn.value = localStorage.getItem(LAST_PROV_KEY) || '';
  const curSel = el('select', 'ky-control');
  curSel.innerHTML = '<option value="CNY">CNY ¥</option><option value="USD">USD $</option>';
  curSel.value = localStorage.getItem(LAST_CUR_KEY) || 'CNY';

  for (const [qp, qcur] of QUICK_PROVIDERS) {
    const qc = el('button', 'aib-chip', qp);
    qc.type = 'button';
    qc.addEventListener('click', () => {
      provIn.value = qp;
      curSel.value = qcur;
      titleIn.focus();
    });
    quickChips.append(qc);
  }
  bh.append(quickChips);
  billPanel.append(bh);

  const form = el('form', 'aib-bill-form');
  const titleIn = el('input', 'ky-control');
  titleIn.placeholder = '项目 (如 Ultra 会员)';
  titleIn.required = true;
  const amtIn = el('input', 'ky-control');
  amtIn.type = 'number';
  amtIn.step = '0.01';
  amtIn.min = '0.01';
  amtIn.placeholder = '金额';
  amtIn.required = true;
  const addBtn = el('button', 'primary', '+ 记一笔');
  addBtn.type = 'submit';
  form.append(provIn, titleIn, amtIn, curSel, addBtn);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const provider = provIn.value.trim();
    const title = titleIn.value.trim();
    const amount = Number(amtIn.value);
    const currency = curSel.value;
    if (!provider || !title || !Number.isFinite(amount) || amount <= 0) {
      notifyToast('请填写有效的平台、项目和正数金额', { kind: 'error' });
      return;
    }
    localStorage.setItem(LAST_PROV_KEY, provider);
    localStorage.setItem(LAST_CUR_KEY, currency);

    const month = new Date().toISOString().slice(0, 7);
    const tempId = `opt-${Date.now()}`;
    const optItem = { id: tempId, provider, title, amount, currency, cycle: 'monthly', month, pending: true };
    if (!currentData) currentData = { tokens: [], bills: [], summary: {} };
    const snapshot = structuredClone(currentData);
    currentData.bills = [optItem, ...(currentData.bills || [])];
    recomputeSummary(currentData);
    paint(root);

    try {
      const saved = await invoke('ai_bill_add', { provider, title, amount, currency, cycle: 'monthly', month });
      if (currentData?.bills) {
        currentData.bills = currentData.bills.map((b) => (b.id === tempId ? saved : b));
        recomputeSummary(currentData);
        paint(root);
      }
      notifyToast(`已记录 ${provider} · ${fmtMoney(amount, currency)}`, { kind: 'success', id: 'aib-bill-add' });
    } catch (err) {
      currentData = snapshot;
      paint(root);
      notifyToast(`记账失败，已回滚: ${err}`, { kind: 'error' });
    }
  });
  billPanel.append(form);

  const list = el('div', 'aib-bills');
  for (const b of data.bills || []) {
    const row = el('div', `aib-bill-row${b.pending ? ' pending' : ''}`);
    const meta = el('div', 'aib-bill-meta');
    meta.append(
      el('span', 'aib-pill', b.provider),
      el('strong', '', b.title),
      el('span', 'hint', b.pending ? '同步中…' : b.month)
    );
    const right = el('div', 'aib-bill-meta');
    right.append(el('span', 'aib-bill-amt', fmtMoney(b.amount, b.currency)));
    const delBtn = el('button', 'quiet', '×');
    delBtn.type = 'button';
    delBtn.disabled = Boolean(b.pending);
    delBtn.addEventListener('click', async () => {
      const snapshot = structuredClone(currentData);
      currentData.bills = (currentData.bills || []).filter((item) => item.id !== b.id);
      recomputeSummary(currentData);
      paint(root);
      try {
        await invoke('ai_bill_delete', { id: b.id });
      } catch (err) {
        currentData = snapshot;
        paint(root);
        notifyToast(`删除失败，已恢复: ${err}`, { kind: 'error' });
      }
    });
    right.append(delBtn);
    row.append(meta, right);
    list.append(row);
  }
  if (!(data.bills || []).length) {
    list.append(el('span', 'hint', '暂无账单记录，可点上方平台标签快速记一笔'));
  }
  billPanel.append(list);
  root.append(billPanel);
}
