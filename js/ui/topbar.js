import { h } from './dom.js';
import { clamp, formatPosition } from '../util.js';

export function renderTopbar(app) {
  const { store, engine, t } = app;
  const p = store.project;
  const btn = (label, title, onclick, cls = '') => h('button', { class: `btn ${cls}`, title, 'aria-label': title, onclick }, label);
  const group = (...kids) => h('div', { class: 'group' }, kids);

  app.el.pos = h('div', { class: 'pos', title: 'bar.beat.16th' }, formatPosition(engine.currentBeat()));
  app.el.masterMeter = h('div', { class: 'meter-fill' });

  const bpm = h('input', {
    class: 'bpm', type: 'number', min: 20, max: 300, step: 1, title: 'BPM', 'aria-label': 'BPM', value: p.bpm,
    onchange: () => { p.bpm = clamp(Math.round(+bpm.value) || 120, 20, 300); store.commit(); },
  });

  const master = h('input', {
    type: 'range', min: 0, max: 1, step: 0.01, class: 'master', title: t('master'), 'aria-label': t('master'), value: p.masterVolume,
    oninput: () => { p.masterVolume = +master.value; engine.sync(); },
    onchange: () => store.commit(),
  });

  app.el.top.replaceChildren(
    h('div', { class: 'logo' }, 'DAW'),
    group(
      btn('⏮', t('toStart'), () => engine.seek(0)),
      btn(engine.playing ? '■' : '▶', engine.playing ? t('stop') : t('play'), () => app.togglePlay(), `play ${engine.playing ? 'on' : ''}`),
      btn('●', t('record'), () => app.toggleRecord(), `rec ${app.rec ? 'on' : ''}`),
      btn('⟲', t('loop'), () => { p.loop.on = !p.loop.on; store.commit(); }, p.loop.on ? 'on' : ''),
      btn('♩', t('metronome'), () => { engine.metronome = !engine.metronome; app.render(); }, engine.metronome ? 'on' : ''),
    ),
    app.el.pos,
    h('label', { class: 'bpm-wrap' }, bpm, h('span', null, 'BPM')),
    group(
      h('button', { class: 'btn', title: t('undo'), 'aria-label': t('undo'), disabled: !store.undoStack.length, onclick: () => store.undo() }, '↶'),
      h('button', { class: 'btn', title: t('redo'), 'aria-label': t('redo'), disabled: !store.redoStack.length, onclick: () => store.redo() }, '↷'),
    ),
    group(btn('−', t('zoomOut'), () => app.zoom(1 / 1.5)), btn('+', t('zoomIn'), () => app.zoom(1.5))),
    h('div', { class: 'master-wrap' }, h('span', { class: 'dim' }, t('master')), master, h('div', { class: 'meter' }, app.el.masterMeter)),
    h('div', { class: 'spacer' }),
    group(
      btn(t('new'), t('new'), () => app.newProject(), 'text'),
      btn(t('open'), t('open'), () => app.openFile(), 'text'),
      btn(t('save'), t('save'), () => app.saveFile(), 'text'),
      btn(t('exportWav'), t('exportWav'), () => app.exportWav(), 'text accent'),
    ),
    group(
      btn(t('demo'), t('demo'), () => app.loadDemo(), 'text'),
      btn('MIDI', t('midi'), () => app.connectMidi(), `text ${app.midiOn ? 'on' : ''}`),
      btn(store.ui.lang === 'ja' ? 'EN' : '日本語', 'Language', () => app.setLang(store.ui.lang === 'ja' ? 'en' : 'ja'), 'text'),
      btn('?', t('help'), () => app.showHelp(), 'text'),
    ),
  );
}
