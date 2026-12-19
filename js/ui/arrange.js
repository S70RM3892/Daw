import { h, drag, isDoubleClick } from './dom.js';
import { newClip, projectEnd, faderGain } from '../model.js';
import { snapTo, formatDb } from '../util.js';

export const HEAD_W = 236;
export const ICONS = { synth: '∿', gm: '🎹', drums: '🥁', audio: '🎤' };

export function arrangeBeats(p) {
  return Math.max(64, Math.ceil((projectEnd(p) + 32) / 4) * 4);
}

export function renderArrange(app) {
  const { store, engine, t } = app;
  const p = store.project;
  const ui = store.ui;
  const ppb = ui.ppb;
  const laneH = ui.touch ? 88 : 76;
  const total = arrangeBeats(p);
  const W = total * ppb;
  const grid = ppb >= 40 ? 0.25 : ppb >= 14 ? 1 : 4; // arrangement snap follows zoom

  const select = (trackId, clipId = null) => {
    if (ui.selTrack === trackId && ui.selClip === clipId) return;
    ui.selTrack = trackId;
    ui.selClip = clipId;
    ui.selNotes.clear();
    store.uiChanged();
  };

  // ---- ruler ----
  const ruler = h('div', { class: 'ruler', style: `width:${W}px` });
  const barStep = ppb * 4 >= 44 ? 1 : ppb * 4 >= 22 ? 2 : ppb * 4 >= 11 ? 4 : 8;
  for (let bar = 0; bar < total / 4; bar += barStep) {
    ruler.append(h('div', { class: 'bar-num', style: `left:${bar * 4 * ppb}px` }, String(bar + 1)));
  }
  if (p.loop.end > p.loop.start) {
    ruler.append(h('div', { class: `loop-region ${p.loop.on ? 'on' : ''}`, style: `left:${p.loop.start * ppb}px;width:${(p.loop.end - p.loop.start) * ppb}px` }));
  }
  ruler.addEventListener('pointerdown', (e) => {
    const left = ruler.getBoundingClientRect().left;
    const beatAt = (x) => Math.max(0, (x - left) / ppb);
    const b0 = beatAt(e.clientX);
    let moved = false;
    drag((ev) => {
      if (Math.abs(ev.clientX - e.clientX) > 8) moved = true;
      if (!moved) return;
      const a = snapTo(Math.min(b0, beatAt(ev.clientX)), 1);
      const b = Math.max(a + 1, snapTo(Math.max(b0, beatAt(ev.clientX)), 1));
      p.loop = { on: true, start: a, end: b };
      store.touch();
    }, () => {
      if (moved) store.commit();
      else engine.seek(snapTo(b0, grid));
    });
  });

  const inner = h('div', { class: 'arr-inner', style: `width:${HEAD_W + W}px;--ppb:${ppb}px;--lane-h:${laneH}px` },
    h('div', { class: 'ruler-row' }, h('div', { class: 'corner', style: `width:${HEAD_W}px` }, p.name), ruler));

  // ---- tracks ----
  p.tracks.forEach((tr) => {
    const meter = h('div', { class: 'meter-fill' });
    app.addMeter(tr.id, meter);

    const name = h('input', {
      class: 'track-name', value: tr.name, 'aria-label': 'Track name',
      onchange: () => { tr.name = name.value.trim() || tr.name; store.commit(); },
    });
    const volVal = h('span', { class: 'val' }, formatDb(faderGain(tr.volume)));
    const vol = h('input', {
      type: 'range', min: 0, max: 1, step: 0.01, title: t('volume'), 'aria-label': t('volume'), value: tr.volume,
      oninput: () => { tr.volume = +vol.value; volVal.textContent = formatDb(faderGain(tr.volume)); engine.sync(); },
      onchange: () => store.commit(),
    });

    const head = h('div', {
      class: `track-head ${ui.selTrack === tr.id ? 'sel' : ''}`, style: `width:${HEAD_W}px;--c:${tr.color}`,
      onclick: (e) => { if (!e.target.closest('input,button')) select(tr.id, null); },
    },
      h('div', { class: 'th-row' },
        h('span', { class: 'th-icon' }, ICONS[tr.type]), name,
        h('button', { class: `mini ${tr.mute ? 'on-mute' : ''}`, title: t('mute'), 'aria-label': t('mute'), onclick: () => { tr.mute = !tr.mute; store.commit(); } }, 'M'),
        h('button', { class: `mini ${tr.solo ? 'on-solo' : ''}`, title: t('solo'), 'aria-label': t('solo'), onclick: () => { tr.solo = !tr.solo; store.commit(); } }, 'S'),
        h('button', { class: 'mini del', title: t('deleteTrack'), 'aria-label': t('deleteTrack'), onclick: () => app.deleteTrack(tr) }, '×')),
      h('div', { class: 'th-row' }, vol, volVal),
      h('div', { class: 'th-row' }, h('div', { class: 'meter' }, meter)));

    const lane = h('div', { class: 'lane', style: `width:${W}px`, data: { trackId: tr.id } });
    // `click` (not pointerdown) so that a finger can still scroll the timeline from an empty lane.
    lane.addEventListener('click', (e) => {
      if (e.target !== lane) return;
      const beat = (e.clientX - lane.getBoundingClientRect().left) / ppb;
      const create = tr.type !== 'audio' && (ui.tool === 'draw' || isDoubleClick(`lane:${tr.id}`));
      if (!create) { select(tr.id, null); return; }
      const clip = newClip(Math.floor(beat / 4) * 4, 4, tr.name);
      tr.clips.push(clip);
      ui.selTrack = tr.id;
      ui.selClip = clip.id;
      ui.selNotes.clear();
      ui.tab = 'editor';
      store.commit();
    });

    for (const c of tr.clips) lane.append(clipEl(app, tr, c, ppb, grid, laneH, select));
    inner.append(h('div', { class: 'track-row' }, head, lane));
  });

  inner.append(h('div', { class: 'add-row' },
    h('div', { class: 'add-btns', id: 'add-btns' },
      h('button', { class: 'btn text', onclick: () => app.addTrack('gm') }, t('addGm')),
      h('button', { class: 'btn text', onclick: () => app.addTrack('synth') }, t('addSynth')),
      h('button', { class: 'btn text', onclick: () => app.addTrack('drums') }, t('addDrums')),
      h('button', { class: 'btn text', onclick: () => app.pickAudio() }, t('addAudio')))));

  if (p.loop.on && p.loop.end > p.loop.start) {
    inner.append(h('div', { class: 'loop-shade', style: `left:${HEAD_W + p.loop.start * ppb}px;width:${(p.loop.end - p.loop.start) * ppb}px` }));
  }
  app.el.playhead = h('div', { class: 'playhead' });
  inner.append(app.el.playhead);
  app.el.arr.replaceChildren(inner);

  // ---- floating zoom buttons (pinch works too) ----
  app.el.arrFloat.replaceChildren(
    h('div', { class: 'spacer' }),
    h('div', { class: 'actions' },
      h('button', { class: 'btn', title: t('zoomOut'), 'aria-label': t('zoomOut'), onclick: () => app.zoom(1 / 1.5) }, '−'),
      h('button', { class: 'btn', title: t('zoomIn'), 'aria-label': t('zoomIn'), onclick: () => app.zoom(1.5) }, '+')));
}

function clipEl(app, tr, c, ppb, grid, laneH, select) {
  const { store, engine } = app;
  const ui = store.ui;
  const cv = h('canvas', { class: 'clip-cv' });
  const el = h('div', {
    class: `clip ${ui.selClip === c.id ? 'sel' : ''} ${tr.type}`,
    style: `left:${c.start * ppb}px;width:${Math.max(4, c.length * ppb - 1)}px;--c:${tr.color}`,
    data: { clipId: c.id },
  }, h('div', { class: 'clip-name' }, c.name || tr.name), cv, h('div', { class: 'clip-handle' }));

  if (tr.type === 'audio') drawWave(cv, c, engine, ppb, store.project.bpm, laneH);
  else drawNotes(cv, c, ppb, laneH);

  // Tap / click: erase, select, or (double) open the editor.
  const activate = () => {
    if (ui.tool === 'erase') {
      tr.clips.splice(tr.clips.indexOf(c), 1);
      if (ui.selClip === c.id) ui.selClip = null;
      store.commit();
      return false;
    }
    if (isDoubleClick(`clip:${c.id}`) && tr.type !== 'audio') ui.tab = 'editor';
    if (ui.selTrack === tr.id && ui.selClip === c.id) store.uiChanged();
    else select(tr.id, c.id);
    return true;
  };

  // A finger only drags a clip that is already selected; otherwise the touch scrolls the timeline
  // and the tap (click) selects it. Mouse and pen act immediately.
  el.addEventListener('click', () => { if (app.lastPointer === 'touch' && ui.selClip !== c.id) activate(); });
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    if (e.pointerType === 'touch' && ui.selClip !== c.id && ui.tool !== 'erase') return;
    e.stopPropagation();
    const resize = e.target.classList.contains('clip-handle');
    if (!activate()) return;
    const o = { start: c.start, length: c.length };
    let cur = tr;
    let moved = false;
    drag((ev) => {
      if (!moved && Math.abs(ev.clientX - e.clientX) + Math.abs(ev.clientY - e.clientY) < 6) return;
      moved = true;
      const db = snapTo((ev.clientX - e.clientX) / ppb, grid);
      if (resize) {
        c.length = Math.max(grid, o.length + db);
        if (tr.type === 'audio') {
          const buf = engine.buffers.get(c.bufferId);
          if (buf) c.length = Math.min(c.length, ((buf.duration - (c.offset || 0)) * store.project.bpm) / 60);
        }
      } else {
        c.start = Math.max(0, o.start + db);
        const id = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.lane')?.dataset.trackId;
        const target = id && store.track(id);
        if (target && target !== cur && target.type === cur.type) {
          cur.clips.splice(cur.clips.indexOf(c), 1);
          target.clips.push(c);
          cur = target;
          ui.selTrack = cur.id;
        }
      }
      store.touch();
    }, () => { if (moved) store.commit(); });
  });
  return el;
}

function sizeCanvas(cv, c, ppb, laneH) {
  cv.width = Math.min(8000, Math.max(1, Math.round(c.length * ppb)));
  cv.height = laneH - 26;
  return cv.getContext('2d');
}

function drawNotes(cv, c, ppb, laneH) {
  const g = sizeCanvas(cv, c, ppb, laneH);
  if (!c.notes.length) return;
  let lo = 127;
  let hi = 0;
  for (const n of c.notes) { lo = Math.min(lo, n.pitch); hi = Math.max(hi, n.pitch); }
  const span = Math.max(12, hi - lo + 1);
  const sx = cv.width / c.length;
  const rh = Math.max(2, Math.min(5, cv.height / span));
  g.fillStyle = 'rgba(255,255,255,.9)';
  for (const n of c.notes) {
    if (n.start >= c.length) continue;
    const y = cv.height - ((n.pitch - lo + 1) / span) * (cv.height - rh) - rh * 0.5;
    g.fillRect(n.start * sx, y, Math.max(1.5, Math.min(n.length, c.length - n.start) * sx - 1), rh);
  }
}

function drawWave(cv, c, engine, ppb, bpm, laneH) {
  const g = sizeCanvas(cv, c, ppb, laneH);
  const pk = engine.peaks.get(c.bufferId);
  if (!pk) return;
  const mid = cv.height / 2;
  const secPerPx = c.length * (60 / bpm) / cv.width;
  g.fillStyle = 'rgba(255,255,255,.85)';
  for (let x = 0; x < cv.width; x++) {
    const i0 = Math.floor(((c.offset || 0) + x * secPerPx) * pk.perSec);
    const i1 = Math.max(i0 + 1, Math.floor(((c.offset || 0) + (x + 1) * secPerPx) * pk.perSec));
    let m = 0;
    for (let i = i0; i < i1 && i < pk.data.length; i++) if (pk.data[i] > m) m = pk.data[i];
    const hh = Math.max(0.5, m * mid);
    g.fillRect(x, mid - hh, 1, hh * 2);
  }
}
