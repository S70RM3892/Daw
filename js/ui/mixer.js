import { h } from './dom.js';
import { faderGain } from '../model.js';
import { formatDb } from '../util.js';
import { ICONS } from './arrange.js';

/** Mixer tab: one vertical channel strip per track plus the master. */
export function renderMixer(app) {
  const { store, engine, t } = app;
  const p = store.project;

  const strip = ({ id, name, color, icon, obj, key, track }) => {
    const meter = h('div', { class: 'meter-fill' });
    app.addMeter(id, meter);
    const val = h('div', { class: 'val' }, formatDb(faderGain(obj[key])));
    const fader = h('input', {
      type: 'range', class: 'vfader', min: 0, max: 1, step: 0.01, 'aria-label': `${name} ${t('volume')}`, value: obj[key],
      oninput: () => { obj[key] = +fader.value; val.textContent = formatDb(faderGain(obj[key])); engine.sync(); },
      onchange: () => store.commit(),
    });
    const small = (label, o, k, min, max, step) => {
      const inp = h('input', {
        type: 'range', min, max, step, 'aria-label': `${name} ${label}`, value: o[k],
        oninput: () => { o[k] = +inp.value; engine.sync(); },
        onchange: () => store.commit(),
        ondblclick: () => { o[k] = 0; store.commit(); },
      });
      return h('label', { class: 'mx-small' }, h('span', null, label), inp);
    };
    return h('div', {
      class: `strip ${track && store.ui.selTrack === id ? 'sel' : ''} ${track ? '' : 'master'}`, style: `--c:${color}`,
      onclick: (e) => { if (track && !e.target.closest('input,button') && store.ui.selTrack !== id) { store.ui.selTrack = id; store.ui.selClip = null; store.uiChanged(); } },
    },
      h('div', { class: 'strip-name' }, h('span', null, icon), h('span', { class: 'nm' }, name)),
      track && small(t('pan'), track, 'pan', -1, 1, 0.05),
      track && small(t('reverb'), track.fx, 'reverb', 0, 1, 0.01),
      h('div', { class: 'strip-fader' }, fader, h('div', { class: 'vmeter' }, meter)),
      val,
      track && h('div', { class: 'strip-btns' },
        h('button', { class: `mini ${track.mute ? 'on-mute' : ''}`, 'aria-label': `${name} ${t('mute')}`, onclick: () => { track.mute = !track.mute; store.commit(); } }, 'M'),
        h('button', { class: `mini ${track.solo ? 'on-solo' : ''}`, 'aria-label': `${name} ${t('solo')}`, onclick: () => { track.solo = !track.solo; store.commit(); } }, 'S')));
  };

  const left = app.el.mixer.scrollLeft;
  app.el.mixer.replaceChildren(
    ...p.tracks.map((tr) => strip({ id: tr.id, name: tr.name, color: tr.color, icon: ICONS[tr.type], obj: tr, key: 'volume', track: tr })),
    h('div', { class: 'spacer' }),
    strip({ id: null, name: t('master'), color: '#e6e8ee', icon: '🔊', obj: p, key: 'masterVolume', track: null }));
  app.el.mixer.scrollLeft = left;
}
