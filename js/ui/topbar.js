import { h } from './dom.js';
import { clamp, formatPosition } from '../util.js';
import { stationLabel } from './station.js';

export const TOOLS = [['draw', '✏️', 'toolDraw'], ['select', '👆', 'toolSelect'], ['erase', '🧽', 'toolErase']];

export function renderTopbar(app) {
  const { store, engine, t } = app;
  const p = store.project;
  const ui = store.ui;
  const btn = (label, title, onclick, cls = '', id) => h('button', { class: `btn ${cls}`, title, 'aria-label': title, onclick, id }, label);
  const group = (...kids) => h('div', { class: 'group' }, kids);

  app.el.pos = h('div', { class: 'pos', title: 'bar.beat.16th' }, formatPosition(engine.currentBeat()));

  const setBpm = (v) => { p.bpm = clamp(Math.round(v) || 120, 20, 300); store.commit(); };
  const bpm = h('input', {
    class: 'bpm', type: 'number', min: 20, max: 300, step: 1, inputMode: 'numeric', title: 'BPM', 'aria-label': 'BPM', value: p.bpm,
    onchange: () => setBpm(+bpm.value),
  });

  app.el.top.replaceChildren(
    h('div', { class: 'logo' }, 'Beats', h('b', null, 'forge')),
    h('div', { class: 'group', id: 'transport' },
      btn('⏮', t('toStart'), () => engine.seek(0)),
      btn(engine.playing ? '■' : '▶', engine.playing ? t('stop') : t('play'), () => app.togglePlay(), `play ${engine.playing ? 'on' : ''}`, 'btn-play'),
      btn('●', t('record'), () => app.toggleRecord(), `rec ${app.rec ? 'on' : ''}`),
      btn('⟲', t('loop'), () => { p.loop.on = !p.loop.on; store.commit(); }, p.loop.on ? 'on' : ''),
      btn('♩', t('metronome'), () => { engine.metronome = !engine.metronome; app.render(); }, engine.metronome ? 'on' : '')),
    app.el.pos,
    h('div', { class: 'bpm-wrap' },
      btn('−', 'BPM −', () => setBpm(p.bpm - 1), 'step'), bpm, btn('+', 'BPM +', () => setBpm(p.bpm + 1), 'step'),
      h('span', null, 'BPM')),
    h('div', { class: 'group tools', id: 'tools', role: 'radiogroup' },
      TOOLS.map(([id, icon, key]) => h('button', {
        class: `btn tool ${ui.tool === id ? 'on' : ''}`, role: 'radio', 'aria-checked': String(ui.tool === id), 'aria-label': t(key), title: t(key),
        onclick: () => app.setTool(id),
      }, h('span', { class: 'ico' }, icon), h('span', { class: 'lbl' }, t(key))))),
    group(
      h('button', { class: 'btn', title: t('undo'), 'aria-label': t('undo'), disabled: !store.undoStack.length, onclick: () => store.undo() }, '↶'),
      h('button', { class: 'btn', title: t('redo'), 'aria-label': t('redo'), disabled: !store.redoStack.length, onclick: () => store.redo() }, '↷')),
    h('div', { class: 'spacer' }),
    h('button', { class: 'btn text st-open', id: 'btn-station', onclick: () => app.openStation() }, h('span', { class: 'ico' }, '🔁'), h('span', { class: 'lbl' }, stationLabel(ui.lang))),
    btn('☰', t('menu'), () => app.showMenu(), 'menu-btn', 'btn-menu'),
  );
}

export function renderMenu(app) {
  const { t, store } = app;
  const dlg = app.el.menu;
  const item = (icon, label, fn, cls = '') => h('button', {
    class: `menu-item ${cls}`, onclick: () => { dlg.close(); fn(); },
  }, h('span', { class: 'ico' }, icon), label);
  dlg.replaceChildren(
    h('h2', null, store.project.name),
    h('div', { class: 'menu-grid' },
      item('📄', t('new'), () => app.newProject()),
      item('📂', t('open'), () => app.openFile()),
      item('💾', t('save'), () => app.saveFile()),
      item('🎧', t('exportWav'), () => app.exportWav(), 'accent'),
      item('🎵', t('demo'), () => app.loadDemo()),
      item('🎹', t('midi'), () => app.connectMidi()),
      item('❔', t('tutorial'), () => app.startTutorial()),
      item('⌨️', t('shortcuts'), () => app.showHelp()),
      item('🌐', store.ui.lang === 'ja' ? 'English' : '日本語', () => app.setLang(store.ui.lang === 'ja' ? 'en' : 'ja'))),
    h('form', { method: 'dialog' }, h('button', { class: 'btn text' }, t('close'))));
}
