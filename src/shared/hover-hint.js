/**
 * hover-hint.js - a title="..." shown in the dashboard's look.
 *
 * The browser draws its own black box for a title, which no CSS can reach. So
 * while the mouse is on such an element its title is taken off, which keeps
 * the browser's box away, and is put back when the mouse leaves.
 */
import '../../design/shared/hover-hint.css';

const WAIT = 350, GAP = 10, EDGE = 8;
let box = null, on = null, text = '', timer = 0, x = 0, y = 0;

function leave() {
  clearTimeout(timer);
  if (box) box.classList.remove('on');
  if (on && !on.hasAttribute('title')) on.setAttribute('title', text);   // the page may have set a new one meanwhile
  on = null;
}

function show() {
  if (!on || !on.isConnected) return;
  if (!box) { box = document.createElement('div'); box.id = 'hoverHint'; box.setAttribute('aria-hidden', 'true'); document.body.appendChild(box); }
  box.textContent = text;
  const r = on.getBoundingClientRect(), w = box.offsetWidth, h = box.offsetHeight;
  /* under the element, or under the mouse when the element is tall */
  const low = r.height > 60 ? y + 14 : r.bottom, high = r.height > 60 ? y : r.top;
  const top = low + GAP + h > innerHeight - EDGE ? high - GAP - h : low + GAP;
  box.style.left = Math.max(EDGE, Math.min(innerWidth - w - EDGE, x - w / 2)) + 'px';
  box.style.top = Math.max(EDGE, top) + 'px';
  box.classList.add('on');
}

document.addEventListener('mousemove', (e) => { x = e.clientX; y = e.clientY; }, { passive: true });
document.addEventListener('mouseover', (e) => {
  if (on && on.contains(e.target) && !on.hasAttribute('title')) {
    const inner = e.target.closest('[title]');
    if (!inner || !on.contains(inner)) return;                            // still on the same element
  }
  const el = e.target.closest && e.target.closest('[title]:not(iframe)');
  leave();
  if (!el || !el.title.trim() || el.closest('#pulseChat')) return;        // the chat box keeps its own
  on = el; text = el.title; x = e.clientX; y = e.clientY;
  el.removeAttribute('title');
  timer = setTimeout(show, WAIT);
});
document.documentElement.addEventListener('mouseleave', leave);
document.addEventListener('mousedown', leave, true);
document.addEventListener('scroll', leave, true);
