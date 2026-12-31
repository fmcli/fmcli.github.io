// Chat with the Apple model through the helper (fmcli.pl) running on this Mac.
import { streamReader, explain } from './core.js';
import { track } from './track.js';
const $ = (id) => document.getElementById(id);
const local = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
const base = local ? '' : 'http://127.0.0.1:1977';
let turns = [], running = null;

const say = (text, bad = false) => { $('state').textContent = text; $('state').classList.toggle('bad', bad); };
async function connect() {
  $('connect').disabled = true; say('Looking for the helper\u2026');
  try {
    const r = await fetch(base + '/health', { cache: 'no-store' });
    if (!r.ok) throw new Error('none');
    const models = (await r.json()).models ?? [], ready = models.filter((m) => m.available);
    if (!ready.length) { say(`The helper is running, but the model is not ready. ${models[0]?.reason ?? ''} Check that Apple Intelligence is on in System Settings.`, true); return; }
    $('which').replaceChildren(...ready.map((m) => new Option(m.name === 'system' ? 'On this Mac (system)' : m.name === 'pcc' ? 'Apple\u2019s servers (pcc, Private Cloud Compute)' : m.name, m.name)));
    where(); $('setup').hidden = true; $('chat').hidden = false; $('say').focus({ preventScroll: true }); say(''); track('helper connected');
  } catch {
    track('helper not reached');
    say(local ? 'The helper is not running here. Start it with the command above.'
      : 'This page could not reach the helper. Check that the command is still running in Terminal, and that your browser is allowed to use your local network. The page the helper opened, http://127.0.0.1:1977, avoids this.', true);
  } finally { $('connect').disabled = false; }
}
function where() { $('on').textContent = $('which').value === 'pcc' ? 'Connected. Messages are sent to Apple\u2019s Private Cloud Compute.' : 'Connected. The model runs on this Mac.'; }

function bubble(who, text) {
  const d = document.createElement('div'), b = document.createElement('b'), t = document.createElement('span');
  d.className = who === 'You' ? 'm you' : 'm'; b.textContent = who; t.textContent = text; d.append(b, t); $('log').append(d); bottom(true); return { d, t };
}
const bottom = (force) => { const l = $('log'); if (force || l.scrollHeight - l.scrollTop - l.clientHeight < 80) l.scrollTop = l.scrollHeight; };

async function send() {
  const text = $('say').value; if (running || !text.trim()) return;
  const heat = $('heat').value.trim();
  if (!$('heat').checkValidity()) { $('err').textContent = 'Temperature must be from 0 to 2.'; return; }
  const inst = $('inst').value.trim(), messages = [...(inst ? [{ role: 'system', content: inst }] : []), ...turns, { role: 'user', content: text }];
  const mine = running = new AbortController();
  track('message sent', { model: $('which').value, turn: turns.length / 2 + 1 });
  $('err').textContent = ''; $('say').value = ''; $('send').hidden = true; $('stop').hidden = false;
  const you = bubble('You', text), it = bubble('Model', ''); it.d.classList.add('wait');
  let got = '', failed = '', gone = false;
  const add = (s) => { if (s) { got += s; it.d.classList.remove('wait'); it.t.textContent = got; bottom(); } };
  try {
    const r = await fetch(base + '/v1/chat/completions', { method: 'POST', signal: mine.signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: $('which').value, messages, stream: true, ...(heat && { temperature: Number(heat) }) }) });
    if (!r.ok) throw new Error((await r.json().catch(() => null))?.error?.message ?? `The helper answered with ${r.status}.`);
    const read = streamReader(), decode = new TextDecoder(), body = r.body.getReader();
    for (let p; !(p = await body.read()).done;) add(read(decode.decode(p.value, { stream: true })));
  } catch (e) {
    add(e.partial);
    if (e.name !== 'AbortError') { gone = e instanceof TypeError; failed = gone ? 'The helper stopped answering. Check that it is still running in Terminal.' : explain(e.message); }
  }
  if (running !== mine) return; // a new chat was started meanwhile
  running = null; $('send').hidden = false; $('stop').hidden = true; it.d.classList.remove('wait');
  if (got) turns.push({ role: 'user', content: text }, { role: 'assistant', content: got });
  else { you.d.remove(); it.d.remove(); if (!$('say').value) $('say').value = text; if (!failed && !mine.signal.aborted) failed = 'The model gave an empty answer. Try again.'; }
  $('err').textContent = failed; $('say').focus({ preventScroll: true });
}

$('ask').onsubmit = (e) => { e.preventDefault(); send(); };
$('say').onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } };
$('stop').onclick = () => { running?.abort(); track('answer stopped'); };
$('fresh').onclick = () => { track('new chat started'); running?.abort(); running = null; turns = []; $('log').replaceChildren(); $('err').textContent = ''; $('send').hidden = false; $('stop').hidden = true; $('say').focus(); };
$('which').onchange = where;
$('connect').onclick = connect;
$('copystart').onclick = async () => {
  track('helper command copied');
  try { await navigator.clipboard.writeText($('start').textContent); $('copystart').textContent = 'Copied'; } catch { getSelection().selectAllChildren($('start')); $('copystart').textContent = 'Press \u2318C'; }
  setTimeout(() => { $('copystart').textContent = 'Copy'; }, 1800);
};
if (local) { $('here').hidden = true; $('read').href = 'https://fmcli.github.io/fmcli.pl'; connect(); }
