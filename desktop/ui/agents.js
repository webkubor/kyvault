import { invoke } from './core.js';
import { notifyToast } from './toast.js';

let overview = null;

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function fmtRelativeTime(sec) {
  if (!sec) return '未检测到活动';
  const diff = Math.max(0, Math.floor(Date.now() / 1000) - Number(sec));
  if (diff < 60) return '刚刚活跃';
  if (diff < 3600) return `${Math.floor(diff / 60)} 分钟前`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} 小时前`;
  return `${Math.floor(diff / 86400)} 天前`;
}

function monogramUrl(name, color) {
  const label = (name || 'AI').slice(0, 2).toUpperCase();
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 28 28"><rect width="28" height="28" rx="7" fill="${color || '#64748B'}"/><text x="50%" y="54%" dominant-baseline="middle" text-anchor="middle" fill="#fff" font-family="system-ui,sans-serif" font-size="11" font-weight="700">${label}</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export function clearAgents() {
  const root = document.getElementById('agents');
  if (root) root.replaceChildren();
}

export async function renderAgents() {
  const root = document.getElementById('agents');
  if (!root) return;
  try {
    overview = await invoke('agent_access_overview');
  } catch (err) {
    root.replaceChildren(el('p', 'error', String(err)));
    return;
  }
  paint(root);
}

function paint(root) {
  root.replaceChildren();
  const agents = overview?.agents || [];
  const refs = overview?.available_refs || [];
  const installedCount = agents.filter((a) => a.installed).length;
  const mcpCount = agents.filter((a) => a.mcp_configured).length;
  const authCount = agents.filter((a) => (a.authorized_refs || []).length > 0).length;

  const head = el('div', 'ag-head');
  const titleWrap = el('div', '');
  titleWrap.append(
    el('strong', '', '本机 AI Agent 探测与授权'),
    el('div', 'ag-head-sub', '源自 @webkubor/agent-kit 清单，支持一键接入 kyvault MCP 与凭据授权')
  );
  const refreshBtn = el('button', 'quiet', '重新探测');
  refreshBtn.type = 'button';
  refreshBtn.addEventListener('click', () => renderAgents());
  head.append(titleWrap, refreshBtn);
  root.append(head);

  const kpis = el('div', 'ag-kpis');
  for (const [label, val] of [
    ['已安装 Agent', `${installedCount} / ${agents.length}`],
    ['已接入 MCP', String(mcpCount)],
    ['已授权凭据 Agent', String(authCount)],
  ]) {
    const kpi = el('div', 'ag-kpi');
    kpi.append(el('span', 'ag-kpi-label', label), el('span', 'ag-kpi-val', val));
    kpis.append(kpi);
  }
  root.append(kpis);

  const grid = el('div', 'ag-grid');
  for (const ag of agents) {
    const card = el('div', `ag-card${ag.installed ? '' : ' dim'}`);
    const top = el('div', 'ag-top');
    const idBox = el('div', 'ag-id');
    const iconWrap = el('div', 'ag-icon');
    const img = document.createElement('img');
    img.alt = ag.name;
    img.src = `icons/agents/${ag.icon}`;
    img.onerror = () => {
      img.onerror = null;
      img.src = monogramUrl(ag.name, ag.color);
    };
    iconWrap.append(img);

    const textBox = el('div', '');
    textBox.append(
      el('div', 'ag-name', ag.name),
      el('div', 'ag-meta', `${ag.cli} · ${fmtRelativeTime(ag.last_active_at)}`)
    );
    idBox.append(iconWrap, textBox);

    const mcpBtn = el('button', ag.mcp_configured ? 'quiet' : 'primary', ag.mcp_configured ? 'MCP 已接入' : '接入 MCP');
    mcpBtn.type = 'button';
    const formatSupported = ag.mcp_format === 'json' || ag.mcp_format === 'toml';
    mcpBtn.disabled = ag.mcp_configured || !formatSupported;
    if (!formatSupported && !ag.mcp_configured) mcpBtn.textContent = '格式暂不支持';
    mcpBtn.addEventListener('click', async () => {
      mcpBtn.disabled = true;
      mcpBtn.textContent = '接入中…';
      try {
        await invoke('agent_access_install_mcp', { agentId: ag.id });
        ag.mcp_configured = true;
        notifyToast(`已将 kyvault MCP 写入 ${ag.name}`, { kind: 'success' });
        paint(root);
      } catch (err) {
        notifyToast(`接入失败: ${err}`, { kind: 'error' });
        paint(root);
      }
    });
    top.append(idBox, mcpBtn);

    const pills = el('div', 'ag-pills');
    pills.append(
      el('span', `ag-pill${ag.installed ? ' ok' : ''}`, ag.installed ? '已安装' : '未安装'),
      el('span', 'ag-pill', ag.cli_found ? 'CLI 就绪' : '无 CLI'),
      el('span', 'ag-pill', ag.skills_exists ? 'Skills 目录就绪' : '无 Skills 目录')
    );

    const grantList = el('div', 'ag-grants');
    for (const ref of ag.authorized_refs || []) {
      const chip = el('span', 'ag-grant-chip');
      chip.append(el('span', '', ref));
      const rm = el('button', '', '×');
      rm.type = 'button';
      rm.title = '撤销授权';
      rm.addEventListener('click', async () => {
        const prev = [...ag.authorized_refs];
        ag.authorized_refs = ag.authorized_refs.filter((r) => r !== ref);
        paint(root);
        try {
          await invoke('agent_access_revoke', { agentId: ag.id, reference: ref });
          notifyToast(`已撤销 ${ag.name} 对 ${ref} 的授权`, { kind: 'success' });
        } catch (err) {
          ag.authorized_refs = prev;
          paint(root);
          notifyToast(`撤销失败: ${err}`, { kind: 'error' });
        }
      });
      chip.append(rm);
      grantList.append(chip);
    }

    const grantRow = el('div', 'ag-grant-row');
    const sel = el('select', 'ky-control');
    const ungranted = refs.filter((r) => !(ag.authorized_refs || []).includes(r));
    if (ungranted.length) {
      for (const r of ungranted) {
        const opt = document.createElement('option');
        opt.value = r;
        opt.textContent = r;
        sel.append(opt);
      }
    } else {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = refs.length ? '已授权全部密钥' : '密钥库暂无凭据';
      sel.append(opt);
      sel.disabled = true;
    }
    const grantBtn = el('button', 'quiet', '+ 授权');
    grantBtn.type = 'button';
    grantBtn.disabled = !ungranted.length;
    grantBtn.addEventListener('click', async () => {
      const ref = sel.value;
      if (!ref) return;
      const prev = [...(ag.authorized_refs || [])];
      ag.authorized_refs = [...prev, ref];
      paint(root);
      try {
        await invoke('agent_access_grant', { agentId: ag.id, reference: ref });
        notifyToast(`已授权 ${ag.name} 使用 ${ref}`, { kind: 'success' });
      } catch (err) {
        ag.authorized_refs = prev;
        paint(root);
        notifyToast(`授权失败: ${err}`, { kind: 'error' });
      }
    });
    grantRow.append(sel, grantBtn);

    card.append(top, pills, grantList, grantRow);
    grid.append(card);
  }
  root.append(grid);
}
