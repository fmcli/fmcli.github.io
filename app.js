import { build } from './core.js';
import { track } from './track.js';
const $ = (id) => document.getElementById(id), form = $('form'), tabs = [...document.querySelectorAll('[role=tab]')];
const notes = {
  fm: 'Runs in Terminal on macOS 27 or later. fm respond has no temperature or length setting, so use one of the other tabs for those.',
  curl: 'For sh, bash and zsh on macOS, Linux and WSL, with curl 7.76 or later. Quoting differs in PowerShell, cmd and fish.',
  python: 'Python 3 standard library only. Nothing to install.',
  js: 'Runs in Node 18 or later. In a browser the server must also allow your page through CORS.',
};
const starts = { apple: ['http://localhost:1976', 'system'], openai: ['http://localhost:1234', 'my-model'], ollama: ['http://localhost:11434', 'my-model'] };
let lang = 'fm', result = null, api = 'apple';
function draw() {
  const cfg = Object.fromEntries(new FormData(form));
  const apple = cfg.api === 'apple';
  if (cfg.api !== api) {
    // Swap the address and model only if they are still the ones filled in for the old choice.
    ['base', 'model'].forEach((k, i) => { if ($(k).value === starts[api][i]) cfg[k] = $(k).value = starts[cfg.api][i]; });
    api = cfg.api; track('api changed', { api });
    if (!apple && lang === 'fm') return pick($('t-curl'));
    if (apple) return pick($('t-fm'));
  }
  $('t-fm').hidden = !apple; for (const x of document.querySelectorAll('[data-not-apple]')) x.hidden = apple;
  $('ctxbox').hidden = cfg.api !== 'ollama';
  form.querySelectorAll('[aria-invalid]').forEach((x) => x.removeAttribute('aria-invalid'));
  try { result = build(cfg); $('msg').textContent = result.warnings.join(' '); $('code').textContent = result[lang]; }
  catch (e) { result = null; $('msg').textContent = e.message; $('code').textContent = ''; if (e.field) $(e.field)?.setAttribute('aria-invalid', 'true'); }
  $('copy').disabled = !result; $('note').textContent = notes[lang] + (apple && lang !== 'fm' && result ? ` Start Apple\u2019s server first: fm serve --port ${new URL(result.url).port || 80}` : '');
}
function pick(t) {
  lang = t.id.slice(2);
  for (const x of tabs) { x.setAttribute('aria-selected', x === t); x.tabIndex = x === t ? 0 : -1; }
  $('panel').setAttribute('aria-labelledby', t.id); draw();
}
tabs.forEach((t) => {
  t.onclick = () => pick(t);
  t.onkeydown = (e) => { const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (d) { const on = tabs.filter((x) => !x.hidden), n = on[(on.indexOf(t) + d + on.length) % on.length]; n.focus(); pick(n); } };
});
$('copy').onclick = async () => {
  if (!result) return;
  let copied = true;
  try { await navigator.clipboard.writeText(result[lang]); $('copy').textContent = 'Copied'; }
  catch { getSelection().selectAllChildren($('code')); $('copy').textContent = 'Press Ctrl+C'; copied = false; }
  track('command copied', { api, language: lang, copied });
  setTimeout(() => { $('copy').textContent = 'Copy'; }, 1800);
};
form.oninput = draw; form.onsubmit = (e) => e.preventDefault(); draw();
