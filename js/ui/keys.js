import { h } from './dom.js';
import { DRUMS } from '../model.js';
import { clamp, noteName, isBlackKey } from '../util.js';

// pointerId -> { trackId, pitch, el }. Module level so held notes survive a re-render.
const held = new Map();

function press(app, e, trackId, pitch, el) {
  release(app, e.pointerId);
  // Harder hits lower on the key / pad, like a real key played nearer its edge.
  const r = el.getBoundingClientRect();
  const vel = clamp(0.45 + 0.55 * ((e.clientY - r.top) / r.height), 0.3, 1);
  app.engine.liveOn(trackId, pitch, vel);
  el.classList.add('down');
  held.set(e.pointerId, { trackId, pitch, el });
}

function release(app, pointerId) {
  const n = held.get(pointerId);
  if (!n) return;
  app.engine.liveOff(n.trackId, n.pitch);
  n.el.classList.remove('down');
  held.delete(pointerId);
}

let wired = false;
function wire(app) {
  if (wired) return;
  wired = true;
  const up = (e) => release(app, e.pointerId);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
  // Sliding a finger across the keys plays each key it reaches (glissando).
  window.addEventListener('pointermove', (e) => {
    const n = held.get(e.pointerId);
    if (!n) return;
    const el = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-pitch]');
    if (el && el !== n.el) press(app, e, n.trackId, +el.dataset.pitch, el);
  });
}

/** Keys tab: an on-screen piano for melodic tracks, pads for drum tracks. */
export function renderKeys(app) {
  const { store, t } = app;
  const ui = store.ui;
  const tr = store.track(ui.selTrack);
  const root = app.el.keys;
  wire(app);
  if (!tr || tr.type === 'audio') {
    root.replaceChildren(h('div', { class: 'empty' }, tr ? t('keysAudio') : t('noTrack')));
    return;
  }
  const down = (pitch) => (e) => { e.preventDefault(); press(app, e, tr.id, pitch, e.currentTarget); };
  const title = h('div', { class: 'keys-bar' },
    h('span', { class: 'swatch', style: `background:${tr.color}` }), h('b', null, tr.name), h('span', { class: 'dim' }, t('keysHint')));

  if (tr.type === 'drums') {
    const order = [36, 38, 42, 46, 39, 45, 50, 49, 37, 56];
    root.replaceChildren(title, h('div', { class: 'pads' }, order.map((pitch) => h('button', {
      class: 'pad', data: { pitch }, onpointerdown: down(pitch),
    }, DRUMS.find((d) => d.pitch === pitch).name))));
    return;
  }

  const base = 48 + ui.octave * 12; // two octaves and a top C, starting at C3 by default
  const shift = (d) => { ui.octave = clamp(ui.octave + d, -2, 3); store.uiChanged(); };
  title.append(h('div', { class: 'spacer' }),
    h('button', { class: 'btn text', 'aria-label': t('octaveDown'), onclick: () => shift(-1) }, '◀ Oct'),
    h('span', { class: 'oct' }, `${noteName(base)} – ${noteName(base + 24)}`),
    h('button', { class: 'btn text', 'aria-label': t('octaveUp'), onclick: () => shift(1) }, 'Oct ▶'));

  const whites = [];
  for (let m = base; m <= base + 24; m++) if (!isBlackKey(m)) whites.push(m);
  const ww = 100 / whites.length;
  const piano = h('div', { class: 'piano' });
  whites.forEach((m, i) => piano.append(h('div', {
    class: 'pk white', style: `left:${i * ww}%;width:${ww}%`, data: { pitch: m }, onpointerdown: down(m),
  }, m % 12 === 0 ? noteName(m) : '')));
  whites.forEach((m, i) => {
    if (m + 1 <= base + 24 && isBlackKey(m + 1)) {
      piano.append(h('div', { class: 'pk black', style: `left:${(i + 0.68) * ww}%;width:${ww * 0.64}%`, data: { pitch: m + 1 }, onpointerdown: down(m + 1) }));
    }
  });
  root.replaceChildren(title, piano);
}
