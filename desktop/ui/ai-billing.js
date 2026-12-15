import { invoke } from './core.js';

let currentData = null;
let probing = false;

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
    root.replaceChildren(el('p', 'error', String(err)));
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

  const head = el('div', 'aib-head');
  const title = el('strong', '', 'AI 账单与 Token 额度');
  const actions = el('div', '');
  const probeBtn = el('button', 'primary', probing ? '探测中…' : '刷新实时余额');
  probeBtn.type = 'button';
  probeBtn.disabled = probing;
  probeBtn.addEventListener('click', () => renderAiBilling(true));
  actions.append(probeBtn);
  head.append(title, actions);
  root.append(head);

  const kpis = el('div', 'aib-kpis');
  const cards = [
    ['AI Token 密钥', String(s.token_count ?? 0)],
    ['CNY 账单合计', fmtMoney(s.total_cny, 'CNY')],
    ['USD 账单合计', fmtMoney(s.total_usd, 'USD')],
  ];
  for (const [label, val] of cards) {
    const kpi = el('div', 'aib-kpi');
    kpi.append(el('span', 'aib-kpi-label', label), el('span', 'aib-kpi-val', val));
    kpis.append(kpi);
  }
  root.append(kpis);

  const byProv = Object.entries(s.by_provider || {}).sort((a, b) => b[1] - a[1]);
  if (byProv.length) {
    const chartPanel = el('section', 'aib-panel');
    const ph = el('div', 'aib-panel-head');
    ph.append(el('h3', '', '平台花费分布'));
    chartPanel.append(ph);
    const maxVal = Math.max(...byProv.map(([, v]) => Number(v) || 0), 1);
    const bars = el('div', 'aib-bars');
    for (const [prov, val] of byProv) {
      const row = el('div', 'aib-bar-row');
      const track = el('div', 'aib-bar-track');
      const fill = el('div', 'aib-bar-fill');
      fill.style.width = `${Math.max(4, Math.round((Number(val) / maxVal) * 100))}%`;
      track.append(fill);
      row.append(el('span', '', prov), track, el('strong', '', Number(val).toFixed(2)));
      bars.append(row);
    }
    chartPanel.append(bars);
    root.append(chartPanel);
  }

  const tokPanel = el('section', 'aib-panel');
  const th = el('div', 'aib-panel-head');
  th.append(el('h3', '', `AI Token (${(data.tokens || []).length})`));
  tokPanel.append(th);
  const tokGrid = el('div', 'aib-tokens');
  for (const tok of data.tokens || []) {
    const card = el('div', 'aib-token');
    const top = el('div', 'aib-token-top');
    top.append(el('span', '', `${tok.platform} · ${tok.name}`));
    const p = tok.probe || {};
    let pillText = '未探测';
    let pillCls = 'aib-pill';
    if (p.status === 'live' && p.balance !== undefined && p.balance !== null) {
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
    const checkedLabel = p.checked_at ? ` · ${new Date(Number(p.checked_at) * 1000).toLocaleTimeString()}` : '';
    card.append(top, el('span', 'aib-token-ref', `${tok.reference} (${tok.masked})${checkedLabel}`));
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
  if (!(data.tokens || []).length) {
    tokGrid.append(el('span', 'hint', '密钥库内暂无 AI 平台 Token'));
  }
  tokPanel.append(tokGrid);
  root.append(tokPanel);

  const billPanel = el('section', 'aib-panel');
  const bh = el('div', 'aib-panel-head');
  bh.append(el('h3', '', `账单明细 (${(data.bills || []).length})`));
  billPanel.append(bh);

  const form = el('form', 'aib-bill-form');
  const provIn = el('input', 'ky-control');
  provIn.placeholder = '平台 (如 Google / Claude)';
  provIn.required = true;
  const titleIn = el('input', 'ky-control');
  titleIn.placeholder = '项目 (如 Ultra 会员)';
  titleIn.required = true;
  const amtIn = el('input', 'ky-control');
  amtIn.type = 'number';
  amtIn.step = '0.01';
  amtIn.min = '0';
  amtIn.placeholder = '金额';
  amtIn.required = true;
  const curSel = el('select', 'ky-control');
  curSel.innerHTML = '<option value="CNY">CNY ¥</option><option value="USD">USD $</option>';
  const addBtn = el('button', 'primary', '+ 记一笔');
  addBtn.type = 'submit';
  form.append(provIn, titleIn, amtIn, curSel, addBtn);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const month = new Date().toISOString().slice(0, 7);
    await invoke('ai_bill_add', {
      provider: provIn.value,
      title: titleIn.value,
      amount: Number(amtIn.value),
      currency: curSel.value,
      cycle: 'monthly',
      month,
    });
    await renderAiBilling(false);
  });
  billPanel.append(form);

  const list = el('div', 'aib-bills');
  for (const b of data.bills || []) {
    const row = el('div', 'aib-bill-row');
    const meta = el('div', 'aib-bill-meta');
    meta.append(el('span', 'aib-pill', b.provider), el('strong', '', b.title), el('span', 'hint', b.month));
    const right = el('div', 'aib-bill-meta');
    right.append(el('span', 'aib-bill-amt', fmtMoney(b.amount, b.currency)));
    const delBtn = el('button', 'quiet', '×');
    delBtn.type = 'button';
    delBtn.addEventListener('click', async () => {
      await invoke('ai_bill_delete', { id: b.id });
      await renderAiBilling(false);
    });
    right.append(delBtn);
    row.append(meta, right);
    list.append(row);
  }
  billPanel.append(list);
  root.append(billPanel);
}
