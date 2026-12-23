/**
 * The main copy is Playspare_Pulse/chat/widget. Edit it there, then run copy-to-dashboard.mjs.
 *
 * The chat box in the corner of the dashboard. It asks the "Pulse chat" helper on this person's own PC
 * (chat/helper/helper.mjs), which asks their own Claude. Nothing typed here goes to any other address.
 *
 * It is off by default. Opening the dashboard once with ?chat=on turns it on in that browser, and ?chat=off
 * turns it off. While it is off nothing is contacted, so nobody else's browser asks for permission.
 */
import { parse } from './markdown.js';
import './pulse-chat.css';
import LOGO from './logo.svg?url';

const HELPER = 'http://127.0.0.1:47821', FLAG = 'pulse_chat', KEEP = 'pulse_chat_messages', MAX_KEPT = 40;
const OFF = `Pulse Chat is not running. Open Pulse Chat from ${/Mac/.test(navigator.userAgent) ? 'Applications' : 'the Start menu'}.`;
const IDEAS = [['How did Android and iOS do last week?', 'bars', '#00e5c3'], ['Why did Android revenue change last week?', 'trend', '#4d9fff'], ['Anything unusual in the last 7 days?', 'warn', '#ffb800']];
const ICON = { bars: 'M5 20v-7M12 20V5M19 20v-10', trend: 'M3 17l6-6 4 4 8-9M15 6h6v6', warn: 'M12 4 21.5 20h-19zM12 10v4.5M12 17.3v.1', go: 'M5 12h14M13 6l6 6-6 6', close: 'M6 6l12 12M18 6 6 18', bin: 'M4 7h16M9.5 7V4h5v3M6.5 7l1 13h9l1-13M10 11v5.5M14 11v5.5', send: 'M12 19V5M5 12l7-7 7 7', stop: 'M7 7h10v10H7z' };

function el(tag, className, ...children) { const e = document.createElement(tag); if (className) e.className = className; e.append(...children); return e; }
function icon(name) {
  const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg'), path = document.createElementNS(ns, 'path');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true'); path.setAttribute('d', ICON[name]); svg.append(path);
  return svg;
}
function logo() { const i = el('img', 'pc-logo'); i.src = LOGO; i.alt = ''; return i; }
function button(className, label, onclick, ...children) { const b = el('button', className, ...children); b.type = 'button'; if (label) { b.setAttribute('aria-label', label); b.title = label; } b.onclick = onclick; return b; }

/* ---- an answer, built from text nodes only ---- */
const inline = parts => parts.map(p => (p.bold ? el('strong', '', ...inline(p.bold)) : p.italic ? el('em', '', ...inline(p.italic)) : p.code ? el('code', '', p.code) : p.text));
const plain = parts => parts.map(p => p.text ?? p.code ?? plain(p.bold ?? p.italic)).join('');
const isNumber = c => /^[-+−–~≈]?\s*[$€£]?\s*[-+−]?[\d.,]+\s*(%|pp|x|s|K|M|k)?$|^[-–—]$/.test(plain(c).trim());
function block(b) {
  if (b.type === 'heading') return el('h4', '', ...inline(b.content));
  if (b.type === 'paragraph') return el('p', '', ...inline(b.content));
  if (b.type === 'code') return el('pre', '', b.text);
  if (b.type === 'list') return el(b.ordered ? 'ol' : 'ul', '', ...b.items.map(i => el('li', 'l' + i.level, ...inline(i.content))));
  const num = b.head.map((_, i) => b.rows.length > 0 && b.rows.every(r => !r[i] || isNumber(r[i])));
  const row = (cells, tag) => el('tr', '', ...b.head.map((_, i) => el(tag, num[i] ? 'num' : '', ...inline(cells[i] ?? []))));
  return el('div', 'pc-table', el('table', '', el('thead', '', row(b.head, 'th')), el('tbody', '', ...b.rows.map(r => row(r, 'td')))));
}

function start() {
  let messages = [], session, job = null, checked = false;
  const list = el('div', 'pc-list'), text = el('textarea'), send = button('pc-send', 'Ask', () => (job ? job.abort() : ask(text.value)), icon('send'));
  const form = el('div', 'pc-form', text, send), fresh = button('pc-new', '', reset, 'New chat'), bin = button('pc-bin', 'Delete this chat', remove, icon('bin'));
  const panel = el('section', 'pc-panel', el('header', '', logo(), el('div', 'pc-title', el('strong', '', 'Pulse chat'), el('small', '', 'Claude on this PC · only reads Pulse')), bin, fresh), list, form);
  const bubble = button('pc-bubble', 'Open Pulse chat', () => open(panel.hidden), logo()), root = el('div', '', panel, bubble);
  root.id = 'pulseChat';
  panel.hidden = true;
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Pulse chat');
  list.setAttribute('aria-live', 'polite');
  Object.assign(text, { rows: 1, maxLength: 3000, placeholder: 'Ask about Pulse' });
  text.setAttribute('aria-label', 'Your question');
  text.oninput = grow;
  text.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!job) ask(text.value); } };
  /* The dashboard has its own keyboard shortcuts, so typing here stays here. */
  root.onkeydown = e => { e.stopPropagation(); if (e.key === 'Escape') open(false); };

  try { ({ messages = [], session } = JSON.parse(sessionStorage.getItem(KEEP)) ?? {}); } catch { /* nothing kept */ }
  const keep = () => { try { sessionStorage.setItem(KEEP, JSON.stringify({ messages: messages.slice(-MAX_KEPT), session })); } catch { /* storage is full or blocked */ } };

  function grow() { text.style.height = 'auto'; text.style.height = `${text.scrollHeight}px`; send.disabled = !job && !text.value.trim(); }
  function bottom() { list.scrollTop = list.scrollHeight; }
  function draw() {
    list.replaceChildren(...(messages.length ? messages.map(bubbleOf) : [welcome()]));
    fresh.hidden = bin.hidden = !messages.length;
    calm();
    grow();
    bottom();
  }
  function bubbleOf(m) {
    if (m.from !== 'claude') return el('div', m.from === 'you' ? 'pc-you' : 'pc-error', m.text);
    const copy = button('pc-copy', '', async () => { await navigator.clipboard.writeText(m.text); copy.textContent = 'Copied'; setTimeout(() => { copy.textContent = 'Copy'; }, 1500); }, 'Copy');
    return el('article', 'pc-claude', ...parse(m.text).map(block), el('footer', '', `${m.seconds}s`, copy));
  }
  function welcome() { return el('div', 'pc-hello', el('h3', '', 'Ask about Pulse'), el('p', '', 'Pick a question or type your own.'), ...IDEAS.map(([q, i, colour]) => { const b = button('pc-idea', '', () => ask(q), el('i', '', icon(i)), el('span', '', q), icon('go')); b.style.setProperty('--kc', colour); return b; })); }

  /* The bin asks once more, in place, because a deleted chat cannot be brought back. */
  let sure;
  function calm() { clearTimeout(sure); sure = undefined; bin.classList.remove('sure'); bin.replaceChildren(icon('bin')); }
  function remove() {
    if (sure) return reset();
    bin.classList.add('sure');
    bin.replaceChildren(icon('bin'), 'Delete?');
    sure = setTimeout(calm, 4000);
  }
  function reset() { job?.abort(); job = null; messages = []; session = undefined; keep(); setBusy(); draw(); text.focus(); }
  function setBusy() { send.replaceChildren(icon(job ? 'stop' : 'send')); send.title = job ? 'Stop' : 'Ask'; send.setAttribute('aria-label', send.title); send.classList.toggle('stop', !!job); }

  function open(on) {
    panel.hidden = !on;
    bubble.classList.toggle('on', on);
    bubble.replaceChildren(on ? icon('close') : logo());
    bubble.title = on ? 'Close Pulse chat' : 'Open Pulse chat';
    bubble.setAttribute('aria-label', bubble.title);
    if (!on) return bubble.focus();
    draw();
    text.focus();
    if (!checked) check();
  }

  /** Says what is missing before a question is typed, not after. */
  async function check() {
    list.querySelector('.pc-off')?.remove();
    let problem = '', app = false;
    try {
      const s = await (await fetch(`${HELPER}/state`)).json();
      app = s.app;
      problem = app ? (!s.code || s.claude !== 'ok' ? 'Pulse Chat on this computer needs a quick setup.' : '') : !s.code ? 'This PC has no Pulse code yet.' : s.claude === 'missing' ? 'Claude is not installed on this PC.' : s.claude === 'old' ? 'Claude on this PC needs an update. Run "claude update" in PowerShell.' : s.claude !== 'ok' ? 'Claude is signed out. Run "claude auth login" in PowerShell.' : '';
    } catch { problem = `${OFF} If your browser asks to connect to apps on this device, click Allow.`; }
    checked = !problem;
    if (problem) list.prepend(el('div', 'pc-off', problem, ...(app ? [button('pc-again', '', () => fetch(`${HELPER}/setup`, { method: 'POST' }).catch(() => {}), 'Open setup')] : []), button('pc-again', '', check, 'Try again')));
  }

  async function ask(question) {
    question = question.trim();
    if (job || !question) return;
    const mine = job = new AbortController(), since = Date.now();
    messages.push({ from: 'you', text: question });
    text.value = '';
    setBusy();
    draw();
    const step = el('span', '', 'Reading your question'), time = el('span', 'pc-time'), work = el('div', 'pc-work', step, time);
    const clock = setInterval(() => { time.textContent = ` · ${Math.round((Date.now() - since) / 1000)}s`; }, 1000);
    list.append(work);
    bottom();
    let last;
    try {
      const res = await fetch(`${HELPER}/ask`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question, session }), signal: mine.signal });
      if (!res.ok) last = await res.json();
      else {
        const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
        for (let rest = ''; ;) {
          const { done, value } = await reader.read();
          if (done) break;
          const lines = (rest + value).split('\n');
          rest = lines.pop();
          for (const line of lines) { last = JSON.parse(line); if (last.steps?.length) step.textContent = last.steps.at(-1); }
        }
      }
    } catch { last = { error: mine.signal.aborted ? 'Stopped.' : `${OFF} Then ask again.` }; }
    clearInterval(clock);
    if (job !== mine) return;                          // a new chat was started meanwhile
    job = null;
    if (last?.text) session = last.session;
    messages.push(last?.text ? { from: 'claude', text: last.text, seconds: last.seconds } : { from: 'error', text: last?.error ?? 'The answer stopped halfway. Please try again.' });
    keep();
    setBusy();
    draw();
    /* A finished answer is read from its question down. */
    [...list.querySelectorAll('.pc-you')].at(-1)?.scrollIntoView({ block: 'start' });
  }

  document.body.append(root);
  /* Only for someone signed in. Signing out clears the chat, because the next person may not be the same one. */
  const shell = document.getElementById('appShell');
  let shown;
  const follow = () => {
    const on = shell.style.display !== 'none';
    if (shown && !on) { panel.hidden = true; bubble.classList.remove('on'); bubble.replaceChildren(logo()); reset(); }
    root.hidden = !(shown = on);
  };
  new MutationObserver(follow).observe(shell, { attributes: true, attributeFilter: ['style'] });
  follow();
}

const here = new URL(location.href), wish = here.searchParams.get('chat');
try {
  if (wish === 'on') localStorage.setItem(FLAG, 'on');
  if (wish === 'off') localStorage.removeItem(FLAG);
  if (wish) { here.searchParams.delete('chat'); history.replaceState(history.state, '', here); }
  if (localStorage.getItem(FLAG) === 'on') start();
} catch { /* storage is blocked, so the chat stays off */ }
