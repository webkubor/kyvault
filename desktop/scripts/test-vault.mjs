import assert from 'node:assert/strict';
import { credentialTitle, matchesCredential, searchCredentials } from '../ui/vault.js';

const old = { reference: 'secret://alipay/alipay-app-private-key', platform: 'alipay' };
assert.equal(credentialTitle(old, 'zh-CN'), '支付宝 · 应用私钥');
assert.equal(credentialTitle(old, 'en'), 'Alipay · app private key');
for (const query of ['支付宝 私钥', '私钥 ALIPAY', old.reference]) {
  assert.ok(matchesCredential(old, query));
}
assert.equal(matchesCredential(old, '支付宝 公钥'), false);
const apple = { platform: 'apple', name: 'work-apple-id-password', reference: 'secret://apple/work-apple-id-password',
  account: 'work@example.test', aliases: ['team-login'] };
for (const query of ['Apple 密码', '苹果 密码', 'work@example.test', 'team-login']) {
  assert.ok(matchesCredential(apple, query));
}
assert.equal(credentialTitle({ platform: 'custom', name: 'prod/db-user' }, 'zh-CN'), 'custom · prod · db user');
console.log('旧引用、中英文名称、混合搜索、账号、别名及自定义平台验证通过');

const {credentialSymbol} = await import('../ui/platform-icon.js');
for (const [entry, symbol] of [
  [{platform:'bank', reference:'secret://bank/citic-card'},'citic'],
  [{platform:'bank', name:'cmb-card'},'cmb'],
  [{platform:'bank', name:'日常使用',aliases:['招商银行']},'cmb'],
  [{platform:'bank', name:'stripe-password'},'stripe'],
  [{platform:'bank', name:'uncmbrelated'},'bank'],
  [{platform:'bitiful'},'bitiful'], [{platform:'blog'},'website'],
  [{platform:'apple',name:'cmb-card'},'apple'],
]) assert.equal(credentialSymbol(entry),symbol);

for (const [name,expected] of [['cmbc-card','cmbc'],['农业银行','abc'],['建行杭州支行','ccb'],['ICBC-password','icbc'],['银行账户','bank']]) {
  assert.equal(credentialSymbol({platform:'bank',name}),expected);
}


// 0.5.0: rows read like items — platform, what it is, account — not variable names.
const { credentialParts, groupByPlatform, kindLabel, accountOf, platformLabel } = await import('../ui/vault.js');
const login = { platform: 'alipay', name: 'login-password', kind: 'Password', reference: 'secret://alipay/login-password',
  account: 'owner@example.test · 主账号，绑定手机' };
assert.deepEqual(credentialParts(login, 'zh-CN'), { platform: '支付宝', purpose: '', kind: '登录密码',
  account: 'owner@example.test', note: 'owner@example.test · 主账号，绑定手机' });
assert.equal(credentialParts(login, 'en').platform, 'Alipay');
for (const query of ['支付宝', 'alipay', 'ALIPAY', 'zfb', '登录密码', 'password', 'owner@example', '主账号']) {
  assert.ok(matchesCredential(login, query), query);
}
const appleId = { platform: 'apple', name: 'owner-mail-apple-id-password', kind: '密码', account: 'owner@mail.example',
  reference: 'secret://apple/owner-mail-apple-id-password' };
assert.equal(credentialParts(appleId, 'zh-CN').purpose, 'Apple ID 密码', 'account words drop out of the purpose');
const host = { platform: 'server', name: 'sg-prod/root-password', kind: 'Server Field', account: '', reference: 'secret://server/sg-prod/root-password' };
assert.deepEqual([credentialParts(host, 'zh-CN').platform, credentialParts(host, 'zh-CN').purpose, credentialParts(host, 'zh-CN').kind],
  ['服务器', 'sg-prod · root 密码', '服务器信息']);
assert.ok(matchesCredential(host, '服务器 root'));
const handle = { platform: 'twitter', name: 'dev-access-secret', kind: 'API Secret', account: '@fixtureDev · OAuth 1.0a', reference: 'secret://twitter/dev-access-secret' };
assert.equal(accountOf(handle), '@fixtureDev');
assert.equal(credentialParts(handle, 'zh-CN').platform, 'X');
for (const [kind, zh] of [['Recovery Codes', '恢复码'], ['SSH Private Key', '私钥'], ['Personal Access Token', '访问令牌'], ['Odd Kind', 'Odd Kind']]) {
  assert.equal(kindLabel(kind, 'zh-CN'), zh);
}
assert.equal(platformLabel('tencentcloud', 'zh-CN'), '腾讯云');
assert.ok(matchesCredential({ platform: 'tencent-cloud', name: 'main', kind: 'API Key', reference: 'secret://tencent-cloud/main' }, '腾讯云'));
const groups = groupByPlatform([login, appleId, host, handle, { ...handle, platform: 'x', reference: 'secret://x/other' }], 'zh-CN');
assert.equal(groups.length, 4);
assert.deepEqual([groups[0].key, groups[0].entries.length], ['x', 2], 'twitter and x share one platform group, busiest first');
for (const entry of [login, appleId, host, handle]) {
  const shown = JSON.stringify(credentialParts(entry, 'zh-CN'));
  assert.ok(!shown.includes('secret://'), 'the reference never becomes the headline');
}
console.log('平台名、用途、类型、账号提取、中英文平台搜索与平台分组验证通过');

const { inspectSecretInput, formatPasteFeedback, formatSaveToast } = await import('../ui/secret-feedback.js');
assert.equal(inspectSecretInput('   ').empty, true);
const pasted = inspectSecretInput('  demo-tok-1234567890abcdef  \n');
assert.equal(pasted.trimmedLength, 25);
assert.equal(pasted.hasOuterWhitespace, true);
assert.equal(pasted.preview, 'demo…cdef');

const maskedLine = formatPasteFeedback('  demo-tok-1234567890abcdef  ', { revealed: false, pasted: true, lang: 'zh-CN' });
assert.equal(maskedLine.visible, true);
assert.equal(maskedLine.warn, true);
assert.ok(maskedLine.text.includes('已粘贴 25 字符'));
assert.ok(maskedLine.text.includes('demo…cdef'));
assert.ok(maskedLine.text.includes('首尾空白'));

const revealedLine = formatPasteFeedback('demo-tok-1234567890abcdef', { revealed: true, pasted: true, lang: 'zh-CN' });
assert.equal(revealedLine.warn, false);
assert.ok(revealedLine.text.includes('原文已显示'));

assert.equal(
  formatSaveToast({ status: 'valid', ref: 'secret://openai/main', last4: 'cdef' }, '', 'zh-CN'),
  '校验通过并已存入：secret://openai/main (…cdef)',
);
assert.equal(
  formatSaveToast({ status: 'unverified', ref: 'secret://custom/main', last4: '1234' }, '', 'zh-CN'),
  '已加密存入保险库：secret://custom/main (…1234)',
);
console.log('密钥粘贴反馈、原文对比提示与保存回执文案验证通过');

const imported = { platform: 'shop.example', kind: 'Password', account: 'Work User',
  name: 'chrome-0123456789abcdef', reference: 'secret://shop.example/chrome-0123456789abcdef' };
const fromMac = { ...imported, platform: 'accounts.example', account: 'work@shop.example',
  name: 'apple-0123456789abcdef', reference: 'secret://accounts.example/apple-0123456789abcdef' };
const records = [fromMac, old, imported];
assert.equal(credentialParts(imported, 'zh-CN').purpose, 'Chrome');
assert.equal(accountOf(imported), 'Work User');
assert.equal(credentialParts(fromMac, 'en').purpose, 'Apple Passwords');
assert.deepEqual(searchCredentials(records, 'shop.example'), [imported, fromMac]);
assert.deepEqual(searchCredentials(records, 'Work ＣＨＲＯＭＥ shop'), [imported]);
assert.deepEqual(searchCredentials(records, '来源：apple WORK'), [fromMac]);
assert.deepEqual(searchCredentials(records, 'source:ky'), [old]);
assert.deepEqual(searchCredentials(records, '苹果密码 work'), [fromMac]);
assert.deepEqual(searchCredentials(records, 'https://shop.example/login?next=test'), [imported]);
assert.deepEqual(searchCredentials(records, 'https://shop.example.evil.example/login'), []);
assert.deepEqual(searchCredentials(records, 'https://'), []);
assert.deepEqual(searchCredentials(records, 'https://evil.example@shop.example'), []);
assert.ok(matchesCredential({ ...imported, platform: 'constructor' }, 'constructor'));
assert.deepEqual(searchCredentials(records, 'work user source:apple'), []);
assert.deepEqual(searchCredentials(records, 'WORK@shop.example'), [fromMac]);
assert.deepEqual(searchCredentials(records, 'work'), [fromMac, imported], 'equal ranks preserve input order');
assert.equal(matchesCredential({ ...old, value: 'fixture-ignored' }, 'fixture-ignored'), false);
console.log('导入来源、域名、账号、多词组合与搜索排序验证通过');

const { readFileSync } = await import('node:fs');
const { LANGS } = await import('../ui/i18n.js');
const zhKeys = Object.keys(LANGS['zh-CN']).sort();
const enKeys = Object.keys(LANGS.en).sort();
assert.deepEqual(zhKeys, enKeys, 'zh-CN and en i18n dictionaries must keep exact key parity');
assert.ok(LANGS['zh-CN']['settings.telemetry.desc'].includes('匿名活跃设备数'));
assert.ok(LANGS['zh-CN']['settings.telemetry.desc'].includes('不上传设备编号'));
const html = readFileSync(new URL('../ui/index.html', import.meta.url), 'utf8');
assert.ok(!html.includes('同步到 CS'), 'user-facing UI must not expose internal CS inbox wording');
assert.ok(!html.includes('提交到 CS'), 'user-facing UI must not expose internal CS submit wording');
console.log('设置统计开关文案、反馈弹窗措辞与中英文 i18n 键对齐验证通过');
