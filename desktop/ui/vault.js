// Display vocabulary only. Stored references remain the canonical identifiers;
// the UI leads with platform, purpose and account, the reference is detail.
import { bankNames, credentialSymbol } from './platform-icon.js';

// id → [中文, English, ...extra search words]
const platforms = {
  bank: ['银行', 'Bank'], citic: ['中信银行', 'China CITIC Bank'], cmb: ['招商银行', 'China Merchants Bank'],
  stripe: ['Stripe', 'Stripe'], bitiful: ['缤纷云', 'Bitiful'],
  alipay: ['支付宝', 'Alipay', 'zhifubao', 'zfb'], apple: ['Apple', 'Apple', '苹果', 'icloud', 'apple id'],
  amap: ['高德地图', 'Amap', 'gaode'], aliyun: ['阿里云', 'Alibaba Cloud', 'aliyun'],
  feishu: ['飞书', 'Feishu', 'lark'], lark: ['Lark', 'Lark', '飞书'], larkpay: ['Lark Pay', 'Lark Pay', '飞书支付'],
  github: ['GitHub', 'GitHub'], gitlab: ['GitLab', 'GitLab'], google: ['Google', 'Google', '谷歌', 'gmail'],
  openai: ['OpenAI', 'OpenAI', 'chatgpt'], anthropic: ['Anthropic', 'Anthropic', 'claude'],
  cloudflare: ['Cloudflare', 'Cloudflare', 'cf'], x: ['X', 'X', 'twitter', '推特'],
  xiaohongshu: ['小红书', 'Xiaohongshu', 'rednote', 'xhs'], wechat: ['微信', 'WeChat', 'weixin'],
  wechatpay: ['微信支付', 'WeChat Pay', 'weixin pay'], wecom: ['企业微信', 'WeCom', 'qiye weixin'],
  'tencent-cloud': ['腾讯云', 'Tencent Cloud', 'tencentcloud', 'qcloud'], aws: ['AWS', 'AWS', 'amazon', '亚马逊云'],
  godaddy: ['GoDaddy', 'GoDaddy'], supabase: ['Supabase', 'Supabase'], vercel: ['Vercel', 'Vercel'],
  npm: ['npm', 'npm'], huggingface: ['Hugging Face', 'Hugging Face'], jenkins: ['Jenkins', 'Jenkins'],
  resend: ['Resend', 'Resend'], openrouter: ['OpenRouter', 'OpenRouter'], deepseek: ['DeepSeek', 'DeepSeek', '深度求索'],
  minimax: ['MiniMax', 'MiniMax'], zhipu: ['智谱', 'Zhipu', 'glm', 'bigmodel'], xiaomi: ['小米', 'Xiaomi', 'mimo'],
  hostinger: ['Hostinger', 'Hostinger'], telegram: ['Telegram', 'Telegram', '电报'], moonshot: ['月之暗面', 'Moonshot', 'kimi'],
  qwen: ['通义千问', 'Qwen', 'tongyi'], gemini: ['Gemini', 'Gemini'], modelscope: ['魔搭', 'ModelScope'],
  email: ['邮箱', 'Email', 'mail', '邮件'], server: ['服务器', 'Server', 'ssh', 'vps'], phone: ['手机', 'Phone', '电话'],
  contact: ['联系方式', 'Contacts'], owner: ['个人信息', 'Personal info', '本人'], mac: ['Mac', 'Mac', '电脑'],
  blog: ['博客', 'Blog'], music: ['音乐', 'Music'], crates: ['crates.io', 'crates.io', 'rust'],
  'accounts-legacy': ['旧账号', 'Legacy accounts'], 'legacy-d1-accounts': ['旧账号（D1）', 'Legacy accounts (D1)'],
};
Object.setPrototypeOf(platforms, null);
const sameAs = new Map([
  ['twitter', 'x'], ['tencentcloud', 'tencent-cloud'], ['qcloud', 'tencent-cloud'], ['alibabacloud', 'aliyun'],
  ['banking', 'bank'], ['银行', 'bank'], ['mail', 'email'], ['kimi', 'moonshot'],
]);

// Unknown kinds show as stored.
const kinds = [
  [/^(password|密码|login password|登录密码|login)$/i, '登录密码', 'Password'],
  [/^(db password|database password)$/i, '数据库密码', 'Database password'],
  [/^app password$/i, '应用专用密码', 'App password'],
  [/^api key$/i, 'API Key', 'API key'],
  [/^recovery codes?$/i, '恢复码', 'Recovery codes'],
  [/^(2fa seed|totp)$/i, '两步验证密钥', '2FA seed'],
  [/^(private key|ssh private key|ed25519 私钥)$/i, '私钥', 'Private key'],
  [/^(public key|ssh public key)$/i, '公钥', 'Public key'],
  [/^(access token|personal access token|api token|token|service token|deploy token|project access token)$/i, '访问令牌', 'Access token'],
  [/^(app secret|appsecret|client secret|api secret|secret)$/i, '应用密钥', 'App secret'],
  [/^(app id|client id|corp id)$/i, '应用 ID', 'App ID'],
  [/^(signing key|signing secret)$/i, '签名密钥', 'Signing key'],
  [/^(encryption key|encrypt key|aes key|backup encryption key)$/i, '加密密钥', 'Encryption key'],
  [/^server field$/i, '服务器信息', 'Server detail'],
  [/^webhook$/i, 'Webhook', 'Webhook'],
  [/^cookie$/i, 'Cookie', 'Cookie'],
  [/^(mongodb uri|database url)$/i, '数据库连接', 'Database URL'],
  [/^(银行卡号|card number)$/i, '银行卡号', 'Card number'],
  [/^pin$/i, 'PIN 码', 'PIN'],
];
const purposes = [
  ['app private key', '应用私钥'], ['app public key', '应用公钥'], ['private key', '私钥'],
  ['public key', '公钥'], ['api key', 'API 密钥'], ['aes key', 'AES 密钥'], ['login password', '登录密码'],
  ['app id', '应用 ID'], ['personal pat', '个人访问令牌'], ['pat', '访问令牌'], ['apple id', 'Apple ID'], ['recovery codes', '恢复码'], ['password', '密码'],
  ['backup', '备份'], ['access token', '访问令牌'], ['token', '令牌'], ['pin', 'PIN 码'], ['webhook', 'Webhook'],
];

export function platformKey(entry) {
  const id = String(entry.platform || '').trim().toLowerCase();
  return sameAs.get(id) || id;
}

export function platformLabel(id, lang) {
  const key = sameAs.get(String(id || '').toLowerCase()) || id;
  return platforms[key]?.[lang === 'en' ? 1 : 0] || bankNames.get(key) || key;
}

export function kindLabel(kind, lang) {
  const value = String(kind || '').trim();
  const hit = kinds.find(([pattern]) => pattern.test(value));
  return hit ? hit[lang === 'en' ? 2 : 1] : value;
}

// Imported names encode the source and a digest, never a display label.
function importSource(entry) {
  return entry.kind === 'Password' && /^(chrome|apple)-[0-9a-f]{16}$/.exec(entry.name)?.[1];
}

const emailPattern = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/;
const handlePattern = /(?:^|[\s(（])(@[A-Za-z0-9_]{2,})/;

// Login identity found in the stored account/notes text (email or @handle).
export function accountOf(entry) {
  const text = String(entry.account || '');
  if (importSource(entry)) return text;
  return text.match(emailPattern)?.[0] || text.match(handlePattern)?.[1] || '';
}

// The account field doubles as a free-form note; it is shown when it says more
// than the account itself.
export function noteOf(entry) {
  const text = String(entry.account || '').trim();
  return text && text !== accountOf(entry) ? text : '';
}

function brandOf(entry) {
  const symbol = credentialSymbol(entry);
  return (bankNames.has(symbol) || ['stripe', 'bitiful'].includes(symbol)) ? symbol : platformKey(entry);
}

export function purposeOf(entry, lang) {
  const source = importSource(entry);
  if (source === 'chrome') return 'Chrome';
  if (source === 'apple') return lang === 'en' ? 'Apple Passwords' : 'Apple 密码';
  const english = lang === 'en';
  const brand = brandOf(entry);
  const raw = entry.name || String(entry.reference || '').split('/').slice(3).join('/');
  const platform = String(entry.platform || '');
  const name = raw.startsWith(platform + '-') ? raw.slice(platform.length + 1) : raw;
  // A slash marks a host or profile (server/<host>/<field>); keep that segment verbatim.
  const slash = name.lastIndexOf('/');
  const scope = slash > 0 ? name.slice(0, slash).split('/').join(' · ') : '';
  let words = name.slice(slash + 1).split(/[-_\s]+/).filter(Boolean);
  if (brand !== platform) {
    while (words.length && words[0].toLowerCase() === brand) words.shift();
  }
  // "webkubor-gmail-apple-id-password" with account webkubor@gmail.com → "apple id password".
  const account = accountOf(entry).toLowerCase();
  if (account) {
    const parts = new Set(account.split(/[@.]+/).filter(part => part.length > 1 && part !== 'com'));
    const kept = words.filter(word => !parts.has(word.toLowerCase()));
    if (kept.length) words = kept;
  }
  let purpose = words.join(' ').trim();
  if (scope) purpose = purpose ? `${scope} · ${purpose}` : scope;
  if (!english) {
    if (purpose.toLowerCase() === 'card') purpose = '银行卡';
    for (const [term, label] of purposes) {
      purpose = purpose.replace(new RegExp('\\b' + term + '\\b', 'gi'), label);
    }
  }
  return purpose;
}

function describe(entry, english) {
  const lang = english ? 'en' : 'zh-CN';
  return [platformLabel(brandOf(entry), lang), purposeOf(entry, lang)].filter(Boolean).join(' · ');
}

// Everything a row needs; never includes a value.
export function credentialParts(entry, lang) {
  const kind = kindLabel(entry.kind, lang);
  let purpose = purposeOf(entry, lang);
  const generic = ['main', 'default', 'password', '密码', 'api 密钥', 'api key', 'token', '令牌'];
  if (generic.includes(purpose.toLowerCase()) || purpose.toLowerCase() === kind.toLowerCase()) purpose = '';
  return {
    platform: platformLabel(brandOf(entry), lang),
    purpose,
    kind,
    account: accountOf(entry),
    note: noteOf(entry),
  };
}

export function credentialTitle(entry, lang) {
  return describe(entry, lang === 'en');
}

// Snapshots replace metadata objects on refresh. Weak keys let the search
// index go with the snapshot when the vault locks or the lookup closes.
const indexes = new WeakMap();
const normalize = text => String(text || '').normalize('NFKC').toLowerCase();

function searchIndex(entry) {
  if (indexes.has(entry)) return indexes.get(entry);
  const key = platformKey(entry);
  const source = importSource(entry) || 'ky';
  const primary = [entry.platform, accountOf(entry), entry.account, entry.reference, ...(entry.aliases || [])]
    .filter(Boolean).map(normalize);
  const labels = [entry.kind, kindLabel(entry.kind, 'zh-CN'), kindLabel(entry.kind, 'en'),
    ...(platforms[key] || []), ...(platforms[brandOf(entry)] || []),
    describe(entry, false), describe(entry, true),
    source === 'apple' ? '苹果密码 icloud 钥匙串' : source === 'chrome' ? '谷歌密码 google chrome' : ''];
  const index = { source, host: normalize(entry.platform), primary, labels: normalize(labels.join(' ')) };
  indexes.set(entry, index);
  return index;
}

function searchTerms(query) {
  return normalize(query).trim().split(/\s+/).filter(Boolean).map(word => {
    const source = /^(?:source|来源):(.+)$/.exec(word);
    if (source) return { source: source[1] };
    // A pasted URL must not match a different site's email or a lookalike domain.
    if (/^https?:\/\//.test(word)) {
      try {
        const url = new URL(word);
        return { host: url.username || url.password ? '' : url.host };
      } catch { return { host: '' }; }
    }
    return { word };
  });
}

function relevance(entry, terms) {
  const index = searchIndex(entry);
  let score = 0;
  for (const { source, host, word } of terms) {
    if (source) {
      if (source !== index.source) return -1;
    } else if (host !== undefined) {
      if (!host || index.host !== host) return -1;
    } else if (word === index.host) score += 6;
    else if (index.primary.includes(word)) score += 5;
    else if (index.primary.some(field => field.startsWith(word))) score += 3;
    else if (index.primary.some(field => field.includes(word))) score += 2;
    else if (index.labels.includes(word)) score += 1;
    else return -1;
  }
  return score;
}

export function matchesCredential(entry, query) {
  return relevance(entry, searchTerms(query)) >= 0;
}

export function searchCredentials(entries, query) {
  const terms = searchTerms(query);
  if (!terms.length) return entries;
  return entries.map(entry => ({ entry, score: relevance(entry, terms) }))
    .filter(hit => hit.score >= 0)
    .sort((a, b) => b.score - a.score)
    .map(hit => hit.entry);
}

// Platforms with their entries, busiest first.
export function groupByPlatform(entries, lang) {
  const groups = new Map();
  for (const entry of entries) {
    const key = platformKey(entry);
    if (!groups.has(key)) {
      groups.set(key, { key, label: platformLabel(key, lang), symbol: key === 'bank' ? 'bank' : credentialSymbol(entry), entries: [] });
    }
    groups.get(key).entries.push(entry);
  }
  return [...groups.values()].sort((a, b) =>
    b.entries.length - a.entries.length || a.label.localeCompare(b.label, lang === 'en' ? 'en' : 'zh-CN'));
}
