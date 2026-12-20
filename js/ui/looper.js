import { h } from './dom.js';
import { SLOTS } from '../audio/looper.js';

const COLORS = ['#5b9cff', '#ff7a59', '#49d39a', '#f5c451', '#c77dff', '#4fd1e0'];

/** Looper tab: six loop slots plus the settings they share. */
export function renderLooper(app) {
  const { looper, t, store } = app;
  const busy = !!looper.rec;
  const run = (fn) => async () => {
    try { await fn(); } catch (err) { console.error(err); app.toast(`${t('micDenied')}: ${err.message}`, 5000); }
    app.render();
  };

  const source = h('select', {
    'aria-label': t('lpSource'), value: looper.source, disabled: busy,
    onchange: () => { looper.source = source.value; if (source.value !== 'mic') looper.releaseMic(); app.render(); },
  }, h('option', { value: 'mic' }, t('lpMic')), h('option', { value: 'app' }, t('lpApp')));
  const bars = h('select', {
    'aria-label': t('lpBars'), value: String(looper.bars),
    onchange: () => { looper.bars = +bars.value; app.render(); },
  }, [1, 2, 4, 8].map((n) => h('option', { value: String(n) }, `${n} ${t('lpBarUnit')}`)));
  const running = looper.origin != null;
  const anyLoop = looper.slots.some((s) => s.buffer);

  app.el.lpBeat = h('span', { class: 'lp-beat' }, [0, 1, 2, 3].map(() => h('i')));
  const bar = h('div', { class: 'keys-bar lp-bar' },
    h('label', null, t('lpSource'), source),
    h('label', null, t('lpLength'), bars),
    h('button', { class: `btn text ${looper.click ? 'on' : ''}`, 'aria-pressed': String(looper.click), onclick: () => { looper.click = !looper.click; app.render(); } }, `♩ ${t('lpClick')}`),
    h('span', { class: 'dim lp-tempo' }, `${running ? looper.bpm : store.project.bpm} BPM`), app.el.lpBeat,
    h('div', { class: 'spacer' }),
    h('button', { class: 'btn text', disabled: !anyLoop, onclick: () => (looper.slots.some((s) => s.state === 'playing') ? looper.stopAll() : looper.playAll()) },
      looper.slots.some((s) => s.state === 'playing') ? `■ ${t('lpStopAll')}` : `▶ ${t('lpPlayAll')}`),
    h('button', { class: 'btn text accent', disabled: !anyLoop || busy, onclick: () => app.loopsToArrangement() }, `⤴ ${t('lpSend')}`));

  app.el.lpProg = [];
  const grid = h('div', { class: 'lp-grid' }, Array.from({ length: SLOTS }, (_, i) => {
    const s = looper.slots[i];
    const mine = looper.rec?.slot === s;
    const state = mine ? s.state : s.state === 'armed' || s.state === 'recording' ? 'stopped' : s.state;
    const label = { empty: `● ${t('lpRec')}`, armed: t('lpWait'), recording: `● ${t(looper.rec?.overdub ? 'lpOverdubbing' : 'lpRecording')}`, playing: `▶ ${t('lpPlaying')}`, stopped: `■ ${t('lpStopped')}` }[state];
    const prog = h('div', { class: 'lp-prog' });
    app.el.lpProg[i] = prog;
    const vol = h('input', {
      type: 'range', min: 0, max: 1, step: 0.01, value: s.volume, 'aria-label': `${t('lpLoop')} ${i + 1} ${t('volume')}`,
      oninput: () => looper.setVolume(i, +vol.value),
    });
    return h('div', { class: `lp-slot st-${state}`, style: `--c:${COLORS[i]}`, data: { slot: i } },
      h('button', { class: 'lp-main', disabled: busy && !mine && !s.buffer, 'aria-label': `${t('lpLoop')} ${i + 1}: ${label}`, onclick: run(() => looper.tap(i)) },
        h('span', { class: 'lp-num' }, String(i + 1)),
        h('span', { class: 'lp-state' }, label),
        h('span', { class: 'lp-len' }, s.buffer ? `${Math.round(s.len / looper.bar)} ${t('lpBarUnit')}` : mine ? '' : t('lpEmpty')),
        prog),
      h('div', { class: 'lp-row' },
        h('button', { class: 'btn text', disabled: !s.buffer || busy, title: t('lpOverdub'), onclick: run(() => looper.record(i)) }, `＋ ${t('lpOverdub')}`),
        h('button', { class: 'btn', disabled: !s.prev || busy, title: t('lpUndo'), 'aria-label': `${t('lpLoop')} ${i + 1} ${t('lpUndo')}`, onclick: () => looper.undo(i) }, '↶'),
        h('button', { class: 'btn danger', disabled: !s.buffer && !mine, title: t('lpClear'), 'aria-label': `${t('lpLoop')} ${i + 1} ${t('lpClear')}`, onclick: () => looper.clear(i) }, '🗑')),
      vol);
  }));
  app.el.looper.replaceChildren(bar, grid);
}

/** Called every animation frame while the tab is visible. */
export function tickLooper(app) {
  const { looper } = app;
  const beat = looper.beatInBar();
  [...(app.el.lpBeat?.children || [])].forEach((el, k) => el.classList.toggle('on', k === beat));
  (app.el.lpProg || []).forEach((el, i) => {
    const p = looper.progress(i);
    el.style.transform = `scaleX(${p < 0 ? 0 : p})`;
  });
}
