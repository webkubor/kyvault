import { readFileSync } from 'node:fs';
import { createHash, createPublicKey, verify } from 'node:crypto';
import assert from 'node:assert/strict';
import { basename } from 'node:path';

const config = JSON.parse(readFileSync(new URL('../src-tauri/tauri.conf.json', import.meta.url)));
const lines = value => Buffer.from(value, 'base64').toString().trimEnd().split(/\r?\n/);
const pub = Buffer.from(lines(config.plugins.updater.pubkey)[1], 'base64');
assert.equal(pub.length, 42);
const key = createPublicKey({
  key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), pub.subarray(10)]),
  format: 'der', type: 'spki',
});

const [, , file] = process.argv;
const [, payload, comment, globalSignature] = lines(readFileSync(file + '.sig', 'utf8'));
const sig = Buffer.from(payload, 'base64');
assert.equal(sig.length, 74);
assert.deepEqual(sig.subarray(2, 10), pub.subarray(2, 10));
const algorithm = sig.toString('ascii', 0, 2);
assert(['ED', 'Ed'].includes(algorithm));
const bytes = readFileSync(file);
const message = algorithm === 'ED' ? createHash('blake2b512').update(bytes).digest() : bytes;
assert(verify(null, message, key, sig.subarray(10)), 'Invalid update signature');
assert(comment.startsWith('trusted comment: '));
const trusted = comment.slice('trusted comment: '.length);
assert(verify(null, Buffer.concat([sig.subarray(10), Buffer.from(trusted)]), key,
  Buffer.from(globalSignature, 'base64')), 'Invalid signed metadata');
assert(trusted.split('\t').includes('version:' + config.version));
assert(trusted.split('\t').includes('file:' + basename(file)));
console.log('Verified', basename(file), config.version);
