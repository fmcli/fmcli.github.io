import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import http from 'node:http';
import { build, shellQuote, endpoint, envName, payload } from '../core.js';

const nasty = [`it's "quoted"`, `'''`, `'; touch /tmp/pwned; '`, '$(whoami) `id` ${HOME} $HOME', '!! !x', 'back\\slash \\n \\\\', 'line\nbreak\r\n\ttab', '@/etc/passwd', '-rf --help', '*?[a-z]{1,2} ~ # % & | < > ;', 'é 漢字 🙂', '\u2028\u202e\u0007\u007f', '\ud800 lone', '\0 nul', '"""\'\'\'', '</script>'];
const base = { api: 'openai', base: 'http://localhost:8080', model: 'm', prompt: 'hi' };

test('shellQuote round-trips through sh and bash', () => {
  for (const s of nasty.filter((x) => !/[\0\ud800]/.test(x))) for (const sh of ['sh', 'bash'])
    assert.equal(execFileSync(sh, ['-c', 'printf %s ' + shellQuote(s)]).toString(), s);
  assert.throws(() => shellQuote('a\0b'));
});

test('endpoint accepts the usual ways of writing an address', () => {
  for (const b of ['localhost:1234', 'http://localhost:1234/', 'http://localhost:1234/v1', 'http://localhost:1234/v1/chat/completions/', 'http://localhost:1234/api/chat']) {
    assert.equal(endpoint(b, 'openai'), 'http://localhost:1234/v1/chat/completions');
    assert.equal(endpoint(b, 'ollama'), 'http://localhost:1234/api/chat');
  }
  assert.equal(endpoint('https://x.test/llm/v1', 'openai'), 'https://x.test/llm/v1/chat/completions');
  for (const b of ['', 'ftp://x', 'http://u:p@x', 'http://x?a=1', 'http://']) assert.throws(() => endpoint(b, 'openai'), { field: 'base' });
});

test('key field takes only variable names', () => {
  assert.equal(envName('$LOCAL_API_KEY'), 'LOCAL_API_KEY');
  for (const k of ['sk-abcdefghijklmnop', 'hf_abcdefghijklmnop', '1ABC', 'A B', 'A;id', '$(id)', 'aB3aB3aB3aB3aB3aB3aB3']) assert.throws(() => envName(k), { field: 'keyEnv' });
});

test('options go where each API expects them', () => {
  const o = { ...base, temperature: '0', topP: '0.9', maxTokens: '50', seed: '7', stop: 'END\n\nSTOP', numCtx: '4096', json: true, system: 'S' };
  assert.deepEqual(payload(o), { model: 'm', messages: [{ role: 'system', content: 'S' }, { role: 'user', content: 'hi' }], stream: false, temperature: 0, top_p: 0.9, max_tokens: 50, seed: 7, stop: ['END', 'STOP'], response_format: { type: 'json_object' } });
  const l = payload({ ...o, api: 'ollama' });
  assert.deepEqual(l.options, { temperature: 0, top_p: 0.9, num_predict: 50, seed: 7, stop: ['END', 'STOP'], num_ctx: 4096 });
  assert.equal(l.format, 'json');
  assert.equal(payload(base).stream, false);
});

test('bad input names the field', () => {
  for (const [f, v] of [['model', ' '], ['prompt', ''], ['temperature', 'x'], ['temperature', '-1'], ['topP', '2'], ['maxTokens', '1.5'], ['maxTokens', '0'], ['seed', '1e99']]) assert.throws(() => build({ ...base, [f]: v }), { field: f });
});

test('warns about long commands and plain http keys', () => {
  assert.equal(build({ ...base, prompt: 'a'.repeat(130000) }).warnings.length, 1);
  assert.equal(build({ ...base, base: 'http://10.0.0.2', keyEnv: 'K' }).warnings.length, 1);
  assert.equal(build({ ...base, keyEnv: 'K' }).warnings.length, 0);
});

const run = (cmd, args, input, env) => new Promise((done) => {
  const p = spawn(cmd, args, { env: { ...process.env, no_proxy: '*', NO_PROXY: '*', ...env } });
  let out = '', err = ''; p.stdout.on('data', (d) => out += d); p.stderr.on('data', (d) => err += d);
  p.on('close', (code) => done({ code, out, err })); p.stdin.on('error', () => {}); p.stdin.end(input);
});

test('generated curl, Python and JavaScript send the exact text and read the reply', async (t) => {
  let seen;
  const server = http.createServer((q, r) => {
    let s = ''; q.setEncoding('utf8'); q.on('data', (d) => s += d); q.on('end', () => {
      seen = { url: q.url, auth: q.headers.authorization, body: JSON.parse(s) };
      const oll = q.url.endsWith('/api/chat');
      if (!seen.body.stream) return r.end(JSON.stringify(oll ? { message: { content: 'réply' } } : { choices: [{ message: { content: 'réply' } }] }));
      for (const c of ['ré', 'ply']) r.write(oll ? JSON.stringify({ message: { content: c } }) + '\n' : `data: ${JSON.stringify({ choices: [{ delta: { content: c } }] })}\n\n`);
      r.end(oll ? '{"done":true}\n' : 'data: {"choices":[]}\n\ndata: [DONE]\n\n');
    });
  }).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  t.after(() => server.close());
  const all = nasty.join('\n');
  for (const api of ['openai', 'ollama']) for (const stream of [false, true]) {
    const cfg = { api, stream, base: `http://127.0.0.1:${server.address().port}/it's`, model: `a'b:7b`, system: all, prompt: all, temperature: '0.5', keyEnv: 'TEST_TOKEN' };
    const o = build(cfg), env = { TEST_TOKEN: `v'a "l` };
    for (const [name, cmd, args, src] of [['sh', 'sh', [], o.curl], ['bash', 'bash', [], o.curl], ['python', 'python3', ['-'], o.python], ['js', 'node', ['--input-type=module', '-'], o.js]]) {
      seen = null;
      const res = await run(cmd, args, src, env);
      assert.equal(res.code, 0, `${name} ${api} ${stream}: ${res.err}`);
      assert.deepEqual(seen.body, o.body, name);
      assert.equal(seen.auth, `Bearer v'a "l`);
      assert.match(seen.url, api === 'ollama' ? /\/api\/chat$/ : /\/v1\/chat\/completions$/);
      if (!name.endsWith('sh')) assert.equal(res.out.trim(), 'réply', `${name} ${api} ${stream}`);
    }
    seen = null;
    const missing = await run('sh', [], o.curl, { TEST_TOKEN: '' });
    assert.notEqual(missing.code, 0); assert.equal(seen, null);
  }
});
