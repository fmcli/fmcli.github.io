// Builds request code for local model servers. No DOM access.
export class InputError extends Error { constructor(field, message) { super(message); this.field = field; } }

// POSIX single quoting: safe in sh, bash and zsh for any text without NUL.
export function shellQuote(s) {
  if (s.includes('\0')) throw new Error('Text contains a NUL character, which a shell cannot pass.');
  return "'" + s.replaceAll("'", "'\\''") + "'";
}

// JSON that is also safe to paste: control, zero-width and direction-changing characters become \u escapes.
export function safeJson(value, indent) {
  return JSON.stringify(value, null, indent)
    .replace(/[\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
}

export function toPython(v, pad = '') {
  if (v === true) return 'True';
  if (v === false) return 'False';
  if (v === null) return 'None';
  if (typeof v !== 'object') return safeJson(v);
  const next = pad + '    ';
  const rows = Array.isArray(v) ? v.map((x) => next + toPython(x, next)) : Object.entries(v).map(([k, x]) => `${next}${safeJson(k)}: ${toPython(x, next)}`);
  const [a, b] = Array.isArray(v) ? '[]' : '{}';
  return rows.length ? `${a}\n${rows.join(',\n')},\n${pad}${b}` : a + b;
}

export function endpoint(base, api) {
  let text = String(base ?? '').trim();
  if (!text) throw new InputError('base', 'Enter the server address, such as http://localhost:11434.');
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = 'http://' + text;
  let u;
  try { u = new URL(text); } catch { throw new InputError('base', 'That server address is not a valid URL.'); }
  if (!/^https?:$/.test(u.protocol)) throw new InputError('base', 'The server address must start with http:// or https://.');
  if (u.username || u.password) throw new InputError('base', 'Remove the user name and password from the address.');
  if (u.search || u.hash) throw new InputError('base', 'Remove everything from ? or # onwards in the address.');
  const path = u.pathname.replace(/\/+$/, '').replace(/\/(v1\/chat\/completions|api\/chat|v1|api)$/, '');
  return u.origin + path + (api === 'ollama' ? '/api/chat' : '/v1/chat/completions');
}

function number(cfg, field, label, { int = false, min = 0, max = Infinity } = {}) {
  const raw = String(cfg[field] ?? '').trim();
  if (!raw) return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < min || n > max || (int && !Number.isSafeInteger(n)))
    throw new InputError(field, `${label} must be a ${int ? 'whole ' : ''}number ${max === Infinity ? `of ${min} or more` : `from ${min} to ${max}`}.`);
  return n;
}

export function envName(raw) {
  const s = String(raw ?? '').trim().replace(/^\$/, '');
  if (!s) return '';
  const looksLikeKey = /^(sk|pk|hf|gsk|xai|ghp|key)[-_][A-Za-z0-9_-]{12,}$/.test(s) || s.length > 48 || (s.length >= 20 && /[a-z]/.test(s) && /[A-Z]/.test(s) && /\d/.test(s));
  if (looksLikeKey) throw new InputError('keyEnv', 'That looks like a key. Enter only the name of the variable that holds it, such as LOCAL_API_KEY.');
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(s)) throw new InputError('keyEnv', 'A variable name uses letters, digits and underscores, and cannot start with a digit.');
  return s;
}

export function payload(cfg) {
  const model = String(cfg.model ?? '').trim();
  if (!model) throw new InputError('model', 'Enter the model name your server uses.');
  if (!String(cfg.prompt ?? '').trim()) throw new InputError('prompt', 'Enter a prompt.');
  const messages = [];
  if (String(cfg.system ?? '').trim()) messages.push({ role: 'system', content: cfg.system });
  messages.push({ role: 'user', content: cfg.prompt });
  const temperature = number(cfg, 'temperature', 'Temperature');
  const top_p = number(cfg, 'topP', 'Top p', { max: 1 });
  const max = number(cfg, 'maxTokens', 'Maximum output tokens', { int: true, min: 1 });
  // fm serve ignores top_p, seed, stop and max_tokens, and refuses json_object, so none of them are written.
  if (cfg.api === 'apple') {
    const body = { model, messages, stream: !!cfg.stream };
    if (temperature !== undefined) body.temperature = temperature;
    if (max !== undefined) body.max_completion_tokens = max;
    return body;
  }
  const seed = number(cfg, 'seed', 'Seed', { int: true });
  const stops = String(cfg.stop ?? '').split('\n').map((s) => s.replace(/\r$/, '')).filter(Boolean);
  const stop = stops.length ? stops : undefined;
  const body = { model, messages, stream: !!cfg.stream };
  if (cfg.api === 'ollama') {
    if (cfg.json) body.format = 'json';
    const options = { temperature, top_p, num_predict: max, seed, stop, num_ctx: number(cfg, 'numCtx', 'Context length', { int: true, min: 1 }) };
    for (const k in options) if (options[k] === undefined) delete options[k];
    if (Object.keys(options).length) body.options = options;
  } else {
    const extra = { temperature, top_p, max_tokens: max, seed, stop, response_format: cfg.json ? { type: 'json_object' } : undefined };
    for (const k in extra) if (extra[k] !== undefined) body[k] = extra[k];
  }
  return body;
}

function curl(url, body, key) {
  const lines = [`curl ${/[[\]]/.test(url) ? '--globoff ' : ''}--fail-with-body -sS${body.stream ? ' -N' : ''} ${shellQuote(url)}`, `  -H 'Content-Type: application/json'`];
  if (key) lines.push(`  -H "Authorization: Bearer \${${key}:?is not set}"`);
  lines.push(`  --data-raw ${shellQuote(safeJson(body, 2))}`);
  return lines.join(' \\\n');
}

function python(url, body, key, ollama) {
  const read = !body.stream
    ? `with urllib.request.urlopen(request) as response:\n    data = json.load(response)\nprint(${ollama ? 'data["message"]["content"]' : 'data["choices"][0]["message"]["content"]'})`
    : ollama
      ? `with urllib.request.urlopen(request) as response:\n    for line in response:\n        if line.strip():\n            chunk = json.loads(line)\n            if "error" in chunk:\n                raise RuntimeError(chunk["error"])\n            print(chunk.get("message", {}).get("content", ""), end="", flush=True)\nprint()`
      : `with urllib.request.urlopen(request) as response:\n    for raw in response:\n        line = raw.decode("utf-8").strip()\n        if not line.startswith("data:"):\n            continue\n        event = line[5:].strip()\n        if event == "[DONE]":\n            break\n        chunk = json.loads(event)\n        if "error" in chunk:\n            raise RuntimeError(chunk["error"])\n        for choice in chunk.get("choices", []):\n            print(choice.get("delta", {}).get("content") or "", end="", flush=True)\nprint()`;
  return `import json\n${key ? 'import os\n' : ''}import urllib.request

body = ${toPython(body)}

request = urllib.request.Request(
    ${safeJson(url)},
    data=json.dumps(body).encode("utf-8"),
    headers={
        "Content-Type": "application/json",
${key ? `        "Authorization": "Bearer " + os.environ["${key}"],\n` : ''}    },
)
${read}
`;
}

function js(url, body, key, ollama) {
  const parse = ollama
    ? `    if (!line.trim()) continue;
    const chunk = JSON.parse(line);
    if (chunk.error) throw new Error(chunk.error);
    process.stdout.write(chunk.message?.content ?? "");`
    : `    if (!line.startsWith("data:")) continue;
    const event = line.slice(5).trim();
    if (event === "[DONE]") continue;
    const chunk = JSON.parse(event);
    if (chunk.error) throw new Error(chunk.error.message ?? chunk.error);
    process.stdout.write(chunk.choices?.[0]?.delta?.content ?? "");`;
  const read = !body.stream
    ? `const data = await response.json();\nconsole.log(${ollama ? 'data.message.content' : 'data.choices[0].message.content'});`
    : `const decoder = new TextDecoder();
let buffer = "";
for await (const part of response.body) {
  buffer += decoder.decode(part, { stream: true });
  const lines = buffer.split("\\n");
  buffer = lines.pop();
  for (const line of lines) {
${parse}
  }
}
console.log();`;
  return `// Save as chat.mjs and run with Node 18 or later: node chat.mjs
${key ? `if (!process.env.${key}) throw new Error("${key} is not set");\n` : ''}const body = ${safeJson(body, 2)};

const response = await fetch(${safeJson(url)}, {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
${key ? `    Authorization: \`Bearer \${process.env.${key}}\`,\n` : ''}  },
  body: JSON.stringify(body),
});
if (!response.ok) throw new Error(\`\${response.status} \${await response.text()}\`);
${read}
`;
}

// The same request with Apple's own command. fm respond has no temperature or length option.
export function fmCommand(cfg) {
  const system = String(cfg.system ?? '').trim() ? cfg.system : '';
  const parts = ['fm respond'];
  if (cfg.model !== 'system') parts.push(`--model ${shellQuote(String(cfg.model).trim())}`);
  if (!cfg.stream) parts.push('--no-stream');
  if (system) parts.push(`--instructions ${shellQuote(system)}`);
  return `${parts.join(' ')} \\\n  -- ${shellQuote(cfg.prompt)}`;
}

// Reads a Chat Completions stream piece by piece. Returns the new text; throws if the server reports an error.
export function streamReader() {
  let buffer = '';
  return (text) => {
    buffer += text;
    const lines = buffer.split('\n');
    buffer = lines.pop();
    let out = '';
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      const event = line.slice(5).trim();
      if (!event || event === '[DONE]') continue;
      const chunk = JSON.parse(event);
      if (chunk.error) throw Object.assign(new Error(chunk.error.message ?? 'The model stopped with an error.'), { partial: out });
      out += chunk.choices?.[0]?.delta?.content ?? '';
    }
    return out;
  };
}

export function explain(message) {
  const m = String(message ?? '');
  if (/context size|context window/i.test(m)) return 'This chat is now too long for the model. Start a new chat, or send a shorter message.';
  if (/guardrail|unsafe|sensitive/i.test(m)) return 'Apple\u2019s safety check stopped this answer. Try wording it differently.';
  return m || 'The model could not answer.';
}

export function build(cfg) {
  const ollama = cfg.api === 'ollama';
  const url = endpoint(cfg.base, cfg.api), body = payload(cfg), key = envName(cfg.keyEnv);
  const bytes = new TextEncoder().encode(safeJson(body, 2)).length;
  const warnings = [];
  // Linux limits one command argument to 128 KiB.
  if (bytes > 120000) warnings.push('This request is too long for one shell argument on many systems. Use the Python or JavaScript version.');
  const u = new URL(url);
  if (key && u.protocol === 'http:' && !/^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(u.hostname)) warnings.push('This sends your key over plain http to another machine. Use https if the server supports it.');
  const fm = cfg.api === 'apple' ? fmCommand(cfg) : '';
  return { url, body, warnings, fm, curl: curl(url, body, key), python: python(url, body, key, ollama), js: js(url, body, key, ollama) };
}
