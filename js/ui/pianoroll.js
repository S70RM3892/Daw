import { h, drag } from './dom.js';
import { DRUMS, newNote } from '../model.js';
import { clamp, snapTo, noteName, isBlackKey } from '../util.js';

const KEYS_W = 64;
const HI = 108;
const LO = 21; // A0, low enough for sub-bass lines
let lastLength = 0.5;
let shownClip = null;

const SNAPS = [[1, '1/4'], [0.5, '1/8'], [0.25, '1/16'], [0.125, '1/32'], [1 / 3, '1/8T'], [1 / 6, '1/16T']];

export function renderPianoRoll(app) {
  const { store, engine, t } = app;
  const ui = store.ui;
  const root = app.el.editor;
  const found = store.findClip(ui.selClip);
  app.el.prPlayhead = null;

  if (!found || found.track.type === 'audio') {
    shownClip = null;
    root.replaceChildren(h('div', { class: 'empty' }, found ? t('audioClip') : t('noClip')));
    return;
  }
  const { track, clip } = found;
  const drums = track.type === 'drums';
  const rows = drums ? DRUMS.map((d) => d.pitch) : Array.from({ length: HI - LO + 1 }, (_, i) => HI - i);
  const rowH = drums ? 26 : 16;
  const ppb = ui.prPpb;
  const g = ui.snap;
  const W = clip.length * ppb;
  const H = rows.length * rowH;
  const rowOf = (pitch) => rows.indexOf(pitch);
  const sel = ui.selNotes;

  // ---- toolbar ----
  const selected = clip.notes.filter((n) => sel.has(n.id));
  const nameIn = h('input', {
    class: 'clip-name-in', value: clip.name, 'aria-label': t('clipName'), title: t('clipName'), spellcheck: false,
    onchange: () => { clip.name = nameIn.value; store.commit(); },
  });
  const snapSel = h('select', { 'aria-label': t('snap'), value: String(g), onchange: () => { ui.snap = +snapSel.value; store.uiChanged(); } },
    SNAPS.map(([v, label]) => h('option', { value: String(v) }, label)));
  const velIn = h('input', {
    type: 'range', min: 0.05, max: 1, step: 0.05, disabled: !selected.length, 'aria-label': t('velocity'),
    value: selected[0]?.vel ?? 0.8,
    oninput: () => { for (const n of selected) n.vel = +velIn.value; },
    onchange: () => store.commit(),
  });
  const toolbar = h('div', { class: 'pr-toolbar' },
    h('span', { class: 'swatch', style: `background:${track.color}` }), nameIn,
    h('label', null, t('snap'), snapSel),
    h('label', null, t('velocity'), velIn),
    h('span', { class: 'dim hint' }, t('prHint')));

  // ---- grid ----
  const keys = h('div', { class: 'pr-keys', style: `width:${KEYS_W}px;height:${H}px` });
  const grid = h('div', { class: 'pr-grid', style: `left:${KEYS_W}px;width:${W}px;height:${H}px;--ppb:${ppb}px;--g:${g * ppb}px` });
  rows.forEach((pitch, i) => {
    const black = !drums && isBlackKey(pitch);
    const label = drums ? DRUMS[i].name : pitch % 12 === 0 ? noteName(pitch) : '';
    keys.append(h('div', {
      class: `key ${black ? 'black' : ''} ${drums ? 'drum' : ''}`, style: `top:${i * rowH}px;height:${rowH}px`,
      onpointerdown: () => engine.preview(track.id, pitch),
    }, label));
    grid.append(h('div', { class: `row ${black ? 'black' : ''} ${!drums && pitch % 12 === 0 ? 'c' : ''}`, style: `top:${i * rowH}px;height:${rowH}px` }));
  });

  const startDrag = (e, note, resize) => {
    const x0 = e.clientX;
    const y0 = e.clientY;
    const moving = clip.notes.filter((n) => sel.has(n.id));
    const orig = new Map(moving.map((n) => [n.id, { start: n.start, length: n.length, row: rowOf(n.pitch) }]));
    let heard = note.pitch;
    drag((ev) => {
      const db = snapTo((ev.clientX - x0) / ppb, g);
      const dr = resize ? 0 : Math.round((ev.clientY - y0) / rowH);
      for (const n of moving) {
        const o = orig.get(n.id);
        if (resize) {
          n.length = Math.max(g / 2, o.length + db);
        } else {
          n.start = clamp(o.start + db, 0, Math.max(0, clip.length - g / 2));
          n.pitch = rows[clamp(o.row + dr, 0, rows.length - 1)];
        }
      }
      if (note.pitch !== heard) { heard = note.pitch; engine.preview(track.id, heard, note.vel); }
      store.touch();
    }, () => { lastLength = note.length; store.commit(); });
  };

  for (const n of clip.notes) {
    const r = rowOf(n.pitch);
    if (r < 0 || n.start >= clip.length) continue;
    const el = h('div', {
      class: `note ${sel.has(n.id) ? 'sel' : ''}`,
      style: `left:${n.start * ppb}px;top:${r * rowH + 1}px;width:${Math.max(4, n.length * ppb - 1)}px;height:${rowH - 2}px;--c:${track.color};opacity:${0.45 + n.vel * 0.55}`,
    });
    el.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      if (e.button === 2) return;
      const resize = !drums && e.offsetX > el.offsetWidth - 7;
      if (e.shiftKey) sel.has(n.id) ? sel.delete(n.id) : sel.add(n.id);
      else if (!sel.has(n.id)) { sel.clear(); sel.add(n.id); }
      engine.preview(track.id, n.pitch, n.vel);
      store.uiChanged();
      if (sel.has(n.id)) startDrag(e, n, resize);
    });
    el.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      clip.notes.splice(clip.notes.indexOf(n), 1);
      sel.delete(n.id);
      store.commit();
    });
    grid.append(el);
  }

  grid.addEventListener('contextmenu', (e) => e.preventDefault());
  grid.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const rect = grid.getBoundingClientRect();
    const start = Math.floor((e.clientX - rect.left) / ppb / g + 1e-6) * g;
    const row = clamp(Math.floor((e.clientY - rect.top) / rowH), 0, rows.length - 1);
    if (start >= clip.length) return;
    const length = drums ? g : Math.min(lastLength, clip.length - start);
    const note = newNote(rows[row], start, Math.max(g / 2, length), 0.8);
    clip.notes.push(note);
    sel.clear();
    sel.add(note.id);
    engine.preview(track.id, note.pitch, note.vel);
    store.touch();
    startDrag(e, note, false);
  });

  app.el.prPlayhead = h('div', { class: 'playhead', data: { clipStart: clip.start, left: KEYS_W, ppb } });

  // Keep the scroll container across renders so the view does not jump while editing.
  // (Detaching and re-attaching a scroller would reset its scroll position, so it stays in place.)
  let scroll = root.querySelector(':scope > .pr-scroll');
  const fresh = !scroll || shownClip !== clip.id;
  if (scroll) {
    root.firstElementChild.replaceWith(toolbar);
  } else {
    scroll = h('div', { class: 'pr-scroll' });
    root.replaceChildren(toolbar, scroll);
  }
  scroll.onwheel = (e) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    ui.prPpb = clamp(ui.prPpb * (e.deltaY < 0 ? 1.2 : 1 / 1.2), 24, 400);
    store.uiChanged();
  };
  scroll.replaceChildren(h('div', { class: 'pr-inner', style: `width:${KEYS_W + W}px;height:${H}px` }, grid, keys, app.el.prPlayhead));
  if (fresh) {
    shownClip = clip.id;
    const pitches = clip.notes.map((n) => rowOf(n.pitch)).filter((r) => r >= 0);
    const centre = pitches.length ? (Math.min(...pitches) + Math.max(...pitches)) / 2 : rowOf(60);
    scroll.scrollTop = Math.max(0, centre * rowH - scroll.clientHeight / 2);
    scroll.scrollLeft = 0;
  }
}
