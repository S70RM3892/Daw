import { h } from './dom.js';
import { SYNTH_PRESETS, WAVES } from '../model.js';
import { GM_FAMILIES } from '../audio/sf2.js';

const pct = (v) => `${Math.round(v * 100)}%`;
const sec = (v) => (v < 1 ? `${Math.round(v * 1000)} ms` : `${v.toFixed(2)} s`);
const db = (v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`;

const DELAY_TIMES = [[0.25, '1/16'], [1 / 3, '1/8T'], [0.5, '1/8'], [0.75, '1/8.'], [1, '1/4'], [1.5, '1/4.'], [2, '1/2']];

export function renderDevice(app) {
  const { store, engine, t } = app;
  const tr = store.track(store.ui.selTrack);
  const root = app.el.device;
  if (!tr) {
    root.replaceChildren(h('div', { class: 'empty' }, t('noTrack')));
    return;
  }

  // `map` lets a slider be logarithmic: slider position <-> stored value.
  const slider = (label, obj, key, min, max, step, fmt, map) => {
    const toPos = map ? map.toPos : (v) => v;
    const toVal = map ? map.toVal : (v) => v;
    const val = h('span', { class: 'val' }, fmt(obj[key]));
    const inp = h('input', {
      type: 'range', min, max, step, 'aria-label': label, value: toPos(obj[key]),
      oninput: () => { obj[key] = toVal(+inp.value); val.textContent = fmt(obj[key]); engine.sync(); },
      onchange: () => store.commit(),
    });
    return h('label', { class: 'param' }, h('span', { class: 'lbl' }, label), inp, val);
  };
  const choice = (label, obj, key, options, numeric) => {
    const sel = h('select', {
      'aria-label': label, value: String(obj[key]),
      onchange: () => { obj[key] = numeric ? +sel.value : sel.value; store.commit(); },
    }, options.map(([v, text]) => h('option', { value: String(v) }, text)));
    return h('label', { class: 'param' }, h('span', { class: 'lbl' }, label), sel);
  };
  const section = (title, ...kids) => h('section', { class: 'dev-sec' }, h('h3', null, title), kids);
  const waves = WAVES.map((w) => [w, w]);
  const logHz = { toPos: Math.log2, toVal: (v) => Math.round(2 ** v) };

  const parts = [];

  if (tr.type === 'synth') {
    const s = tr.synth;
    const current = Object.entries(SYNTH_PRESETS).find(([, v]) => JSON.stringify(v) === JSON.stringify(s))?.[0] ?? '';
    const preset = h('select', {
      'aria-label': t('preset'), value: current,
      onchange: () => { if (SYNTH_PRESETS[preset.value]) { tr.synth = { ...SYNTH_PRESETS[preset.value] }; store.commit(); } },
    }, h('option', { value: '' }, '—'), Object.keys(SYNTH_PRESETS).map((k) => h('option', { value: k }, k)));
    parts.push(
      section(t('synth'),
        h('label', { class: 'param' }, h('span', { class: 'lbl' }, t('preset')), preset),
        choice(t('osc1'), s, 'osc1', waves),
        choice(t('osc2'), s, 'osc2', waves),
        choice(t('octave'), s, 'osc2Oct', [[-2, '-2'], [-1, '-1'], [0, '0'], [1, '+1'], [2, '+2']], true),
        slider(t('detune'), s, 'detune', 0, 50, 1, (v) => `${v} ct`),
        slider(t('oscMix'), s, 'mix', 0, 1, 0.01, pct),
        slider(t('unison'), s, 'unison', 1, 7, 1, (v) => `×${v}`),
        slider(t('spread'), s, 'spread', 0, 60, 1, (v) => `${v} ct`)),
      section(t('filter'),
        slider(t('cutoff'), s, 'cutoff', Math.log2(60), Math.log2(16000), 0.01, (v) => `${Math.round(v)} Hz`, logHz),
        slider(t('resonance'), s, 'res', 0.1, 18, 0.1, (v) => v.toFixed(1)),
        slider(t('envAmt'), s, 'envAmt', 0, 5, 0.1, (v) => `${v.toFixed(1)} oct`)),
      section(t('envelope'),
        slider(t('attack'), s, 'a', 0.002, 2, 0.001, sec),
        slider(t('decay'), s, 'd', 0.01, 2, 0.01, sec),
        slider(t('sustain'), s, 's', 0, 1, 0.01, pct),
        slider(t('release'), s, 'r', 0.01, 3, 0.01, sec)));
  } else if (tr.type === 'gm') {
    // 128 General MIDI programs, grouped by family. Names come from the sound bank once it is loaded.
    const names = engine.sf?.programNames();
    const prog = h('select', {
      class: 'big', 'aria-label': t('instrument'), value: String(tr.gm.program),
      onchange: () => { tr.gm.program = +prog.value; store.commit(); engine.preview(tr.id, 60); },
    }, GM_FAMILIES.map((fam, f) => h('optgroup', { label: fam },
      Array.from({ length: 8 }, (_, i) => h('option', { value: String(f * 8 + i) }, `${f * 8 + i + 1}. ${names ? names[f * 8 + i] : '…'}`)))));
    parts.push(section(t('instrument'), prog, !engine.sf && h('p', { class: 'dim info' }, t('sfLoading'))));
  } else if (tr.type === 'drums') {
    const kits = engine.sf ? [...engine.sf.presets.values()].filter((p) => p.bank === 128).sort((a, b) => a.program - b.program) : [];
    if (typeof tr.kit === 'number' && !kits.some((k) => k.program === tr.kit)) kits.push({ program: tr.kit, name: `Kit ${tr.kit}` });
    const kit = h('select', {
      class: 'big', 'aria-label': t('drumKit'), value: String(tr.kit),
      onchange: () => { tr.kit = kit.value === 'synth' ? 'synth' : +kit.value; store.commit(); },
    }, h('option', { value: 'synth' }, t('kitSynth')), kits.map((k) => h('option', { value: String(k.program) }, k.name)),
      !engine.sf && tr.kit === 'synth' && h('option', { value: '0' }, 'Standard'));
    parts.push(section(t('drumKit'), kit, h('p', { class: 'dim info' }, t('drumsInfo'))));
  } else {
    parts.push(section(tr.name, h('p', { class: 'dim info' }, t('audioInfo'))));
  }

  parts.push(
    section(t('eq'),
      slider(t('low'), tr.fx.eq, 'low', -18, 18, 0.5, db),
      slider(t('mid'), tr.fx.eq, 'mid', -18, 18, 0.5, db),
      slider(t('high'), tr.fx.eq, 'high', -18, 18, 0.5, db)),
    section(t('delay'),
      slider(t('mix'), tr.fx.delay, 'mix', 0, 1, 0.01, pct),
      choice(t('time'), tr.fx.delay, 'time', DELAY_TIMES, true),
      slider(t('feedback'), tr.fx.delay, 'feedback', 0, 0.9, 0.01, pct)),
    section(t('space'),
      slider(t('reverb'), tr.fx, 'reverb', 0, 1, 0.01, pct),
      slider(t('chorus'), tr.fx, 'chorus', 0, 1, 0.01, pct),
      slider(t('drive'), tr.fx, 'drive', 0, 1, 0.02, pct)));

  const top = root.scrollTop;
  root.replaceChildren(
    h('div', { class: 'dev-title' }, h('span', { class: 'swatch', style: `background:${tr.color}` }), tr.name),
    h('div', { class: 'dev-grid' }, parts));
  root.scrollTop = top;
}
