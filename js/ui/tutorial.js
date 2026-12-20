import { h } from './dom.js';

const KEY = 'bf.tutorialDone';
// Which element each step points at (null = centred card).
const TARGETS = [null, '#transport', '#tools', '#arr', '#tabs', '#btn-station', '#btn-menu'];

export const tutorialSeen = () => localStorage.getItem(KEY) === '1';

/** First-run guide: dims the screen, highlights one control at a time and explains it. */
export function startTutorial(app) {
  const steps = app.t('tut');
  document.querySelector('.tut')?.remove();
  const hole = h('div', { class: 'tut-hole' });
  const card = h('div', { class: 'tut-card', role: 'dialog', 'aria-modal': 'true' });
  const root = h('div', { class: 'tut' }, hole, card);
  let i = 0;

  const finish = () => {
    localStorage.setItem(KEY, '1');
    window.removeEventListener('resize', show);
    root.remove();
  };
  function show() {
    const [title, text] = steps[i];
    const target = TARGETS[i] && document.querySelector(TARGETS[i]);
    const last = i === steps.length - 1;
    card.replaceChildren(
      h('div', { class: 'tut-step' }, `${i + 1} / ${steps.length}`),
      h('h2', null, title),
      h('p', null, text),
      h('div', { class: 'tut-btns' },
        !last && h('button', { class: 'btn text', onclick: finish }, app.t('skip')),
        h('div', { class: 'spacer' }),
        i > 0 && h('button', { class: 'btn text', onclick: () => { i--; show(); } }, app.t('back')),
        h('button', { class: 'btn text accent', onclick: () => { if (last) finish(); else { i++; show(); } } }, app.t(last ? 'done' : 'next'))));
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    if (!target) {
      hole.style.cssText = `left:${vw / 2}px;top:${vh / 2}px;width:0;height:0`;
      card.style.cssText = 'left:50%;top:50%;transform:translate(-50%,-50%)';
      return;
    }
    const r = target.getBoundingClientRect();
    const pad = 6;
    const box = { l: Math.max(4, r.left - pad), t: Math.max(4, r.top - pad), w: Math.min(vw - 8, r.width + pad * 2), h: Math.min(vh * 0.5, r.height + pad * 2) };
    hole.style.cssText = `left:${box.l}px;top:${box.t}px;width:${box.w}px;height:${box.h}px`;
    // Put the card under the highlight if there is room, otherwise above it.
    const cw = Math.min(380, vw - 24);
    const left = Math.min(vw - cw - 12, Math.max(12, box.l + box.w / 2 - cw / 2));
    const below = box.t + box.h + 12;
    card.style.cssText = below + 190 < vh ? `left:${left}px;top:${below}px;width:${cw}px` : `left:${left}px;bottom:${vh - box.t + 12}px;width:${cw}px`;
  }
  window.addEventListener('resize', show);
  document.body.append(root);
  show();
}
