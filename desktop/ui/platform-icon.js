// Only bundled assets are eligible. A custom vault name never becomes a URL.
import { banks } from './bank-catalog.js';
export const bankNames = new Map(banks.map(bank => [bank.id, bank.name]));
function identifyBank(text) {
  const value = text.toLowerCase();
  const tokens = new Set(value.split(/[^a-z0-9]+/));
  return banks.find(bank => [bank.id, bank.name, ...bank.aliases].some(alias =>
    /[^a-z0-9]/i.test(alias) ? value.includes(alias) : tokens.has(alias.toLowerCase())))?.id;
}
const symbols = new Set([
  'bank', 'website', 'stripe', 'bitiful',
  'alipay', 'alibabacloud', 'amap', 'anthropic', 'apple', 'cloudflare', 'discord',
  'bilibili', 'bluesky', 'deepseek', 'douban', 'facebook', 'instagram', 'linkedin', 'mastodon',
  'sinaweibo', 'threads', 'tiktok', 'xiaohongshu', 'youtube',
  'feishu', 'github', 'gitlab', 'google', 'openai', 'telegram', 'wechat', 'x',
  'godaddy', 'supabase', 'vercel', 'npm', 'huggingface', 'jenkins', 'resend', 'openrouter', 'gmail',
  'minimax', 'xiaomi', 'hostinger', 'moonshotai', 'qwen', 'modelscope', 'googlegemini', 'claude', 'notion',
  'paypal', 'firebase', 'netlify', 'docker', 'qq', 'mongodb', 'googlecloud', 'icloud',
  'server', 'email', 'phone', 'person', 'laptop', 'key',
]);
const aliases = new Map([
  ['twitter', 'x'], ['weibo', 'sinaweibo'], ['微博', 'sinaweibo'], ['小红书', 'xiaohongshu'],
  ['豆瓣', 'douban'], ['哔哩哔哩', 'bilibili'], ['领英', 'linkedin'], ['推特', 'x'],
  ['aliyun', 'alibabacloud'], ['阿里云', 'alibabacloud'], ['支付宝', 'alipay'],
  ['高德地图', 'amap'], ['飞书', 'feishu'], ['苹果', 'apple'], ['微信', 'wechat'], ['dsh', 'deepseek'],
  ['lark', 'feishu'], ['larkpay', 'feishu'], ['wechatpay', 'wechat'], ['微信支付', 'wechat'],
  ['mail', 'email'], ['邮箱', 'email'], ['服务器', 'server'], ['ssh', 'server'], ['vps', 'server'],
  ['手机', 'phone'], ['contact', 'person'], ['owner', 'person'], ['mac', 'laptop'],
  ['kimi', 'moonshotai'], ['moonshot', 'moonshotai'], ['gemini', 'googlegemini'], ['tongyi', 'qwen'],
  ['hugging face', 'huggingface'], ['mimo', 'xiaomi'],
]);
// Brand colours for platforms without a bundled logo (lettered badge).
const badgeColors = new Map([
  ['aws', '#FF9900'], ['tencent-cloud', '#006EFF'], ['tencentcloud', '#006EFF'], ['wecom', '#0082EF'],
  ['zhipu', '#3859FF'], ['crates', '#E57324'], ['creem', '#111111'], ['waffo', '#5B4BFF'],
]);
const raster = new Set(['amap', 'feishu', 'stripe', 'bitiful']);
const monochrome = new Set(['anthropic', 'apple', 'github', 'google', 'openai', 'threads', 'tiktok', 'x',
  'vercel', 'resend', 'openrouter', 'moonshotai', 'notion', 'netlify']);
const glyphs = new Set(['bank', 'website', 'server', 'email', 'phone', 'person', 'laptop', 'key']);
const customIcons = new Map();

export function registerPlatformIcons(entries = []) {
  for (const item of entries) {
    if (!item || !item.id || !item.src) continue;
    const id = String(item.id).trim().toLowerCase();
    customIcons.set(id, String(item.src));
    for (const alias of item.aliases || []) {
      const a = String(alias || '').trim().toLowerCase();
      if (a) aliases.set(a, id);
    }
  }
}

const brands = [
  ['stripe', /(?:^|[^a-z0-9])stripe(?:$|[^a-z0-9])/i],
  ['bitiful', /缤纷云|(?:^|[^a-z0-9])bitiful(?:$|[^a-z0-9])/i],
];
export function credentialSymbol(entry) {
  const id = String(entry.platform || '').trim().toLowerCase();
  const bank = /^(bank|banking|银行)$/.test(id);
  const direct = aliases.get(id) || id;
  if (!bank && (customIcons.has(direct) || symbols.has(direct))) return direct;
  const hints = [id, entry.name, entry.reference, ...(entry.aliases || [])].filter(Boolean).join(' ');
  const identified = identifyBank(bank ? hints : id);
  if (identified) return identified;
  for (const [symbol, pattern] of brands) if (pattern.test(hints)) return symbol;
  if (bank) return 'bank';
  if (/^(blog|website|web|site|博客|网站)$/.test(id) || /^(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}\/?$/i.test(id)) return 'website';
  return id;
}

// Stable hue from the name so an unknown platform keeps its colour between launches.
function hueOf(text) {
  let hash = 0;
  for (const ch of text) hash = (hash * 31 + ch.codePointAt(0)) % 360;
  return hash;
}

export function platformMark(id, name) {
  const label = String(id || '').trim();
  const key = label.toLowerCase();
  const symbol = aliases.get(key) || key;
  const mark = document.createElement('span');
  mark.className = 'platform-mark';
  mark.setAttribute('aria-hidden', 'true');
  if (customIcons.has(symbol) || symbols.has(symbol) || bankNames.has(symbol)) {
    const image = document.createElement('img');
    image.src = customIcons.has(symbol)
      ? customIcons.get(symbol)
      : bankNames.has(symbol)
        ? new URL(`./icons/banks/${symbol}.svg`, import.meta.url).href
        : new URL(`./icons/platforms/${symbol}.${raster.has(symbol) ? 'png' : 'svg'}`, import.meta.url).href;
    image.alt = '';
    image.draggable = false;
    if (monochrome.has(symbol)) image.className = 'mono-mark';
    if (glyphs.has(symbol)) image.className = 'glyph-mark';
    mark.append(image);
  } else {
    const text = String(name || label).trim();
    const letters = /^[\p{Script=Han}]/u.test(text) ? Array.from(text).slice(0, 1) : Array.from(text.replace(/[^\p{L}\p{N}]/gu, '')).slice(0, 2);
    mark.textContent = letters.join('').toUpperCase() || '·';
    mark.classList.add('lettered');
    const color = badgeColors.get(symbol);
    if (color) mark.style.setProperty('--mark-color', color);
    else mark.style.setProperty('--mark-color', `hsl(${hueOf(symbol)} 52% 46%)`);
  }
  return mark;
}
