import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { build, streamReader, explain } from '../core.js';

const root = path.join(import.meta.dirname, '..'), SITE = 'https://fmcli.github.io';
const base = { api: 'apple', base: 'http://localhost:1976', model: 'system', prompt: 'hi' };

test('the Apple request holds only options that fm serve honours', () => {
  const o = build({ ...base, system: 'S', temperature: '0.5', maxTokens: '20', topP: '0.5', seed: '3', stop: 'x', json: 'on' });
  assert.deepEqual(o.body, { model: 'system', messages: [{ role: 'system', content: 'S' }, { role: 'user', content: 'hi' }], stream: false, temperature: 0.5, max_completion_tokens: 20 });
  assert.equal(o.url, 'http://localhost:1976/v1/chat/completions');
});

test('the fm command passes text through the shell unchanged', () => {
  const prompt = `--help it's "$HOME" \`id\`\nline two`, system = `-x 'y'`;
  const cmd = 'fm() { printf "%s\\0" "$@"; }\n' + build({ ...base, prompt, system, model: 'pcc' }).fm;
  assert.deepEqual(execFileSync('bash', ['-c', cmd]).toString().split('\0').slice(0, -1), ['respond', '--model', 'pcc', '--no-stream', '--instructions', system, '--', prompt]);
  assert.equal(build({ ...base, stream: 'on' }).fm, "fm respond \\\n  -- 'hi'");
});

test('analytics runs only on the live site and private areas are blocked', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8'), code = fs.readFileSync(path.join(root, 'analytics.js'), 'utf8');
  for (const id of ['log', 'err', 'say', 'inst', 'form', 'panel']) assert.match(html, new RegExp(`id="${id}" class="ph-no-capture"`), id);
  for (const [hostname, calls] of [['fmcli.github.io', 1], ['127.0.0.1', 0], ['localhost', 0]]) {
    let n = 0; const posthog = { __SV: 1, init: () => { n += 1; } };
    new Function('document', 'window', 'location', 'posthog', code)({}, { posthog }, { hostname }, posthog);
    assert.equal(n, calls, hostname);
  }
});

test('the stream reader handles any split and reports errors', () => {
  const s = ['{"choices":[{"delta":{"role":"assistant"}}]}', '{"choices":[{"delta":{"content":"Hé "}}]}', '{"choices":[{"delta":{"content":"you"}}]}', '[DONE]'].map((x) => `data: ${x}\n\n`).join('');
  for (const n of [1, 3, 1000]) { const read = streamReader(); let out = ''; for (let i = 0; i < s.length; i += n) out += read(s.slice(i, i + n)); assert.equal(out, 'Hé you'); }
  assert.throws(() => streamReader()('data: {"choices":[{"delta":{"content":"a"}}]}\ndata: {"error":{"message":"The session\'s transcript exceeded the model\'s context size."}}\n'), (e) => e.partial === 'a' && /new chat/.test(explain(e.message)));
});

test('the helper passes on allowed requests and refuses the rest', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-')), fake = path.join(dir, 'fm'), port = 20000 + Math.floor(Math.random() * 20000);
  fs.writeFileSync(fake, `#!${process.execPath}
const http = require('http'), sock = process.argv[process.argv.indexOf('--socket') + 1];
http.createServer((q, r) => { let b = ''; q.on('data', (d) => b += d).on('end', () => { if (q.method === 'GET') return r.end('{"models":[{"name":"system","available":true}]}');
  r.write('data: ' + JSON.stringify({ origin: q.headers.origin ?? null, length: b.length }) + '\\n\\n'); setTimeout(() => r.end('data: [DONE]\\n\\n'), 400); }); }).listen(sock);
`, { mode: 0o755 });
  const p = spawn('perl', [path.join(root, 'fmcli.pl'), '--no-open', '--dir', root, '--port', port], { env: { ...process.env, FMCLI_FM: fake } });
  let err = ''; p.stderr.on('data', (d) => err += d);
  t.after(() => { p.kill('SIGKILL'); fs.rmSync(dir, { recursive: true }); });
  await new Promise((ok, no) => { p.stdout.on('data', (d) => /Ready/.test(d) && ok()); p.on('exit', () => no(new Error(err))); });
  const ask = (method, url, headers = {}, body) => new Promise((ok, no) => {
    const q = http.request({ host: '127.0.0.1', port, method, path: url, headers: { ...headers, ...(body !== undefined && { 'Content-Length': Buffer.byteLength(body) }) } }, (r) => { let s = '', first; r.on('data', (d) => { first ??= Date.now(); s += d; }).on('end', () => ok({ code: r.statusCode, h: r.headers, body: s, spread: Date.now() - first })); });
    q.on('error', no); q.end(body);
  });
  const chat = '/v1/chat/completions', type = { 'Content-Type': 'application/json' }, own = `http://127.0.0.1:${port}`, big = JSON.stringify({ x: 'é'.repeat(100000) });
  for (const Origin of [SITE, own]) {
    const r = await ask('POST', chat, { ...type, Origin }, big);
    assert.equal(r.code, 200); assert.match(r.body, /"origin":null/); assert.match(r.body, /DONE/);
    assert.ok(r.spread >= 250, 'the answer should arrive in pieces');
    assert.equal(r.h['access-control-allow-origin'], Origin === SITE ? SITE : undefined);
  }
  const code = async (...a) => (await ask(...a)).code;
  for (const Origin of ['https://evil.example', 'null', 'http://fmcli.github.io', SITE + '.evil.example', `http://127.0.0.1:${port + 1}`]) for (const [m, u] of [['POST', chat], ['OPTIONS', chat], ['GET', '/health']]) {
    const r = await ask(m, u, { ...type, Origin }, m === 'POST' ? '{}' : undefined);
    assert.equal(r.code, 403, `${Origin} ${m}`); assert.equal(r.h['access-control-allow-origin'], undefined);
  }
  assert.equal(await code('POST', chat, type, '{}'), 403);
  assert.equal(await code('POST', chat, { Origin: SITE, 'Content-Type': 'text/plain' }, '{}'), 415);
  assert.equal(await code('GET', '/health', { Host: `evil.example:${port}` }), 403);
  assert.equal(await code('GET', chat, { Origin: SITE }), 405);
  assert.equal(await code('OPTIONS', chat, { Origin: SITE }), 204);
  assert.equal(await code('POST', chat, { ...type, Origin: SITE, 'Content-Length': '99999999' }), 413);
  assert.equal(await code('GET', '/health'), 200);
  assert.match((await ask('GET', '/')).body, /<!doctype html>/i);
  for (const f of ['/chat.js', '/analytics.js', '/track.js', '/app.js', '/core.js', '/style.css', '/guide.css', '/guide.js']) assert.equal(await code('GET', f), 200, f);
  for (const f of ['/README.md', '/../README.md', '/%2e%2e/README.md', '/.git/config']) assert.equal(await code('GET', f), 404, f);
  p.removeAllListeners('exit'); p.kill('SIGINT'); await new Promise((ok) => p.on('exit', ok)); assert.equal(err, '');
});
