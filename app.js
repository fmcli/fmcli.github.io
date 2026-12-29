import { build } from './core.js';
const $ = (id) => document.getElementById(id), form = $('form'), tabs = [...document.querySelectorAll('[role=tab]')];
const notes = {
  curl: 'For sh, bash and zsh on macOS, Linux and WSL, with curl 7.76 or later. Quoting differs in PowerShell, cmd and fish.',
  python: 'Python 3 standard library only. Nothing to install.',
  js: 'Runs in Node 18 or later. In a browser the server must also allow your page through CORS.',
};
let lang = 'curl', result = null;
function draw() {
  const cfg = Object.fromEntries(new FormData(form));
  $('ctxbox').hidden = cfg.api !== 'ollama';
  form.querySelectorAll('[aria-invalid]').forEach((x) => x.removeAttribute('aria-invalid'));
  try { result = build(cfg); $('msg').textContent = result.warnings.join(' '); $('code').textContent = result[lang]; }
  catch (e) { result = null; $('msg').textContent = e.message; $('code').textContent = ''; if (e.field) $(e.field)?.setAttribute('aria-invalid', 'true'); }
  $('copy').disabled = !result; $('note').textContent = notes[lang];
}
function pick(t) {
  lang = t.id.slice(2);
  for (const x of tabs) { x.setAttribute('aria-selected', x === t); x.tabIndex = x === t ? 0 : -1; }
  $('panel').setAttribute('aria-labelledby', t.id); draw();
}
tabs.forEach((t, i) => {
  t.onclick = () => pick(t);
  t.onkeydown = (e) => { const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (d) { const n = tabs[(i + d + tabs.length) % tabs.length]; n.focus(); pick(n); } };
});
$('copy').onclick = async () => {
  if (!result) return;
  try { await navigator.clipboard.writeText(result[lang]); $('copy').textContent = 'Copied'; }
  catch { getSelection().selectAllChildren($('code')); $('copy').textContent = 'Press Ctrl+C'; }
  setTimeout(() => { $('copy').textContent = 'Copy'; }, 1800);
};
form.oninput = draw; form.onsubmit = (e) => e.preventDefault(); draw();
