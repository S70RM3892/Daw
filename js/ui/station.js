// Loop station screen: a full-screen mode of its own, laid out like the hardware —
// tempo / rhythm / input along the top, the two effect banks, then five loop tracks with one
// big button each. The DOM is built once; state changes only touch classes and text, and the
// rings and meters are updated every frame, so presses never wait for a re-render.
import { h, drag, isDoubleClick } from './dom.js';
import { NTRACK } from '../audio/loopcore.js';
import { RHYTHMS, MEMORIES } from '../audio/station.js';
import { fxType } from '../audio/stationfx.js';
import { encodeWav } from '../audio/wav.js';
import { clamp } from '../util.js';

const COLORS = ['#5b9cff', '#ff7a59', '#49d39a', '#c77dff', '#4fd1e0'];
const HOLD_MS = 1500; // hold STOP this long to clear the track
const RING = 2 * Math.PI * 46;

const L = {
  ja: {
    open: 'ルーパー', back: 'DAWへ戻る', tap: 'TAP', rhythm: 'リズム', rhythmVol: 'リズム音量', input: '入力', mic: 'マイク', app: 'アプリの音',
    inLevel: '入力レベル', monitor: 'モニター', all: '全トラック', allStart: '▶ 全部スタート', allStop: '■ 全部ストップ',
    memory: 'メモリー', toDaw: 'DAWへ送る', settings: '設定', help: '使い方',
    inputFx: 'INPUT FX(録る音にかける)', trackFx: 'TRACK FX(FXオンのトラックにかける)',
    track: 'トラック', fxSw: 'FX', undo: '取り消し', redo: 'やり直し', trackSet: 'トラック設定', level: '音量', stopBtn: '停止', holdClear: '長押しで消去',
    s_empty: '録音', s_wait: '待機中…', s_rec: '録音中', s_play: '再生中', s_dub: '重ね録り中', s_stop: '停止中', s_stopping: '停止待ち',
    n_empty: '押すと録音開始', n_wait: '押すと取り消し', n_rec_play: '押すとループ再生', n_rec_dub: '押すと重ね録りへ', n_play: '押すと重ね録り', n_dub: '押すと再生に戻る', n_stop: '押すと再生', n_shot: '押すと頭から再生',
    bars: '小節', sec: '秒',
    reverse: '逆再生', oneShot: 'ワンショット(1回だけ再生)', pan: '左右の位置', startMode: '再生の始め方', stopMode: '停止の仕方', dubMode: '重ね録りの方式', measure: '長さ(小節)', speed: '再生スピード',
    immediate: 'すぐに', fade: 'フェード', loopEnd: 'ループの最後で', overdub: '重ねる', replace1: '置き換え(元の音を聞きながら)', replace2: '置き換え(元の音を消して)',
    free: '自由(止めたところまで)', auto: '1本目と同じ長さ', half: '半分', normal: 'ふつう', double: '2倍', clear: 'このトラックを消去', close: '閉じる',
    recAction: '録音ボタンの順番', raPlay: '録音 → 再生 → 重ね録り', raDub: '録音 → 重ね録り → 再生', quantize: '2本目以降の録音開始', qMeasure: '小節の頭に合わせる', qOff: '押した瞬間',
    autoRec: '音が鳴ったら録音開始(AUTO REC)', autoSens: '感度', bounce: '他のトラックの音も一緒に録る(BOUNCE)',
    latency: '音の遅れ補正', latNow: '現在の補正', latAuto: '自動測定', latAutoHint: 'スピーカーから音を出してマイクで測ります。イヤホンを外して静かな場所で。', latTrim: '手動の微調整', latFail: '測定できませんでした(音量を上げるかイヤホンを外してください)', latDone: '測定しました',
    latReset: '測定値を消す', releaseMic: 'マイクを切る',
    fxType: 'エフェクトの種類', variation: 'バリエーション', moment: '押している間だけオン',
    memSave: '保存', memLoad: '読み込み', memEmpty: '空き', memSaved: '保存しました', memLoaded: '読み込みました', memBad: '読み込めません(空、または録音時と違うオーディオ設定)', memTracks: 'トラック',
    sent: 'ループをDAWのトラックに置きました', nothing: 'ループがまだありません',
    micError: 'マイクが使えません。許可してから「再試行」を押してください', retry: '再試行',
    calHint: '重ね録りのズレを無くすため、最初に一度だけ音の遅れを測定(イヤホンを外し、音量を上げて静かに)', calGo: '測定する', calLater: 'あとで',
    tempoLocked: 'ループがある間はテンポ固定',
    helpBody: [
      ['大きい丸ボタン', '1回目で録音開始、2回目で録音終了と同時にループ再生。もう一度押すと重ね録り、さらに押すと再生に戻る。赤=録音 / 緑=再生 / 黄=重ね録り。'],
      ['■ 停止', '押すと停止。長押し(1.5秒)でそのトラックを消去。'],
      ['↶', '直前の録音・重ね録りを取り消し。もう一度押すとやり直し。'],
      ['1本目のループ', '長さは自由。その長さからテンポが決まり、2本目以降は小節の頭から始まって小節ぴったりの長さになる。'],
      ['INPUT FX / TRACK FX', 'A〜Dを押してオン/オフ。スライダーで効き具合、▾で種類を選ぶ。TRACK FXは各トラックの「FX」をオンにしたトラックだけにかかる。'],
      ['リズム', 'オンにしてから録ると、1本目からリズムのテンポに合わせて録れる。TAPを数回たたくとテンポを設定できる。'],
      ['キーボード', '1〜5 = 各トラックのボタン、Q W E R T = 停止、スペース = 全部スタート/ストップ。'],
    ],
  },
  en: {
    open: 'Looper', back: 'Back to DAW', tap: 'TAP', rhythm: 'Rhythm', rhythmVol: 'Rhythm volume', input: 'Input', mic: 'Microphone', app: 'App sound',
    inLevel: 'Input level', monitor: 'Monitor', all: 'All tracks', allStart: '▶ ALL START', allStop: '■ ALL STOP',
    memory: 'Memory', toDaw: 'Send to DAW', settings: 'Settings', help: 'How to use',
    inputFx: 'INPUT FX (on what you record)', trackFx: 'TRACK FX (on tracks with FX on)',
    track: 'Track', fxSw: 'FX', undo: 'Undo', redo: 'Redo', trackSet: 'Track settings', level: 'Level', stopBtn: 'Stop', holdClear: 'hold to clear',
    s_empty: 'REC', s_wait: 'Waiting…', s_rec: 'Recording', s_play: 'Playing', s_dub: 'Overdubbing', s_stop: 'Stopped', s_stopping: 'Stopping',
    n_empty: 'Press to record', n_wait: 'Press to cancel', n_rec_play: 'Press to loop', n_rec_dub: 'Press to overdub', n_play: 'Press to overdub', n_dub: 'Press to play', n_stop: 'Press to play', n_shot: 'Press to retrigger',
    bars: 'bars', sec: 's',
    reverse: 'Reverse', oneShot: 'One shot (play once)', pan: 'Pan', startMode: 'Start mode', stopMode: 'Stop mode', dubMode: 'Overdub mode', measure: 'Length (bars)', speed: 'Speed',
    immediate: 'Immediate', fade: 'Fade', loopEnd: 'At loop end', overdub: 'Overdub', replace1: 'Replace (hear the old take)', replace2: 'Replace (old take muted)',
    free: 'Free (until you stop)', auto: 'Same as the first loop', half: 'Half', normal: 'Normal', double: 'Double', clear: 'Clear this track', close: 'Close',
    recAction: 'Button order', raPlay: 'Record → play → overdub', raDub: 'Record → overdub → play', quantize: 'Start of later recordings', qMeasure: 'On the bar line', qOff: 'Immediately',
    autoRec: 'Start recording when sound starts (AUTO REC)', autoSens: 'Sensitivity', bounce: 'Also record the other tracks (BOUNCE)',
    latency: 'Latency compensation', latNow: 'Compensating', latAuto: 'Measure', latAutoHint: 'Plays clicks through the speaker and listens with the microphone. Unplug headphones, quiet room.', latTrim: 'Manual trim', latFail: 'Could not measure (turn the volume up or unplug headphones)', latDone: 'Measured',
    latReset: 'Forget measurement', releaseMic: 'Release microphone',
    fxType: 'Effect', variation: 'Variation', moment: 'On only while held',
    memSave: 'Save', memLoad: 'Load', memEmpty: 'empty', memSaved: 'Saved', memLoaded: 'Loaded', memBad: 'Cannot load (empty, or recorded with a different audio setup)', memTracks: 'tracks',
    sent: 'Loops placed on DAW tracks', nothing: 'No loops yet',
    micError: 'The microphone is not available. Allow it, then press Retry', retry: 'Retry',
    calHint: 'To keep overdubs in time, measure the audio delay once (headphones unplugged, volume up, stay quiet)', calGo: 'Measure', calLater: 'Later',
    tempoLocked: 'Tempo is fixed while loops exist',
    helpBody: [
      ['Big round button', 'First press records, second press ends the recording and loops it at once. Press again to overdub, again to go back to playing. Red = record, green = play, yellow = overdub.'],
      ['■ Stop', 'Press to stop. Hold (1.5 s) to clear the track.'],
      ['↶', 'Undo the last recording or overdub. Press again to redo.'],
      ['First loop', 'Any length. It sets the tempo; later loops start on a bar line and are whole bars long.'],
      ['INPUT FX / TRACK FX', 'Press A–D to switch on and off. The slider is the amount, ▾ picks the effect. TRACK FX only affects tracks whose FX switch is on.'],
      ['Rhythm', 'Switch it on before recording and even the first loop locks to its tempo. Tap TAP a few times to set the tempo.'],
      ['Keyboard', '1–5 = track buttons, Q W E R T = stop, Space = all start / stop.'],
    ],
  },
};

let ui = null; // element references, built once

/** A press that reacts on finger-down (no waiting for the finger to lift), and still works from the keyboard. */
const press = (fn) => ({
  onpointerdown: (e) => { if (e.button === 0 || e.pointerType !== 'mouse') { e.preventDefault(); fn(e); } },
  onclick: (e) => { if (e.detail === 0) fn(e); },
});

function build(app) {
  const st = app.station;
  const T = (k) => L[app.store.ui.lang]?.[k] ?? L.en[k];
  const root = document.getElementById('station');
  const btn = (cls, label, title, fn) => h('button', { class: `btn ${cls}`, title, 'aria-label': title, onclick: fn }, label);

  // ---- header ----
  const leds = h('div', { class: 'st-leds', 'aria-hidden': 'true' }, [0, 1, 2, 3].map(() => h('i')));
  const bpm = h('div', { class: 'st-bpm' }, '120.0');
  const bpmDown = btn('step', '−', 'BPM −', () => st.setBpm(st.s.bpm - 1));
  const bpmUp = btn('step', '+', 'BPM +', () => st.setBpm(st.s.bpm + 1));
  const tap = h('button', { class: 'btn text st-tap', ...press(() => st.tap()) }, T('tap'));
  const rhythmBtn = btn('text st-rhythm-btn', `🥁 ${T('rhythm')}`, T('rhythm'), () => st.setRhythm({ on: !st.s.rhythm.on }));
  const rhythmSel = h('select', { 'aria-label': T('rhythm'), onchange: () => st.setRhythm({ pat: +rhythmSel.value }), value: st.s.rhythm.pat },
    RHYTHMS.map((r, i) => h('option', { value: i }, r.name)));
  const source = h('select', { 'aria-label': T('input'), onchange: () => st.setSource(source.value), value: st.s.source },
    h('option', { value: 'mic' }, `🎤 ${T('mic')}`), h('option', { value: 'app' }, `📱 ${T('app')}`));
  const inMeter = h('div', { class: 'meter-fill' });
  const inGain = h('input', { type: 'range', min: 0, max: 3, step: 0.01, 'aria-label': T('inLevel'), value: st.s.inGain, oninput: () => st.setInGain(+inGain.value) });
  const monitor = h('button', { class: 'btn text', title: T('monitor'), 'aria-label': T('monitor'), onclick: () => st.setMonitor(!st.s.monitor) }, '🎧', h('span', { class: 'wide' }, ` ${T('monitor')}`));
  const all = h('button', { class: 'btn text st-all', id: 'st-all', ...press(() => st.all()) }, T('allStart'));
  const micErr = h('div', { class: 'st-micerr', hidden: true }, h('span', null, `⚠ ${T('micError')}`), btn('text', T('retry'), T('retry'), () => st.setSource('mic')));

  const calHint = h('div', { class: 'st-micerr st-calhint', hidden: true }, h('span', null, `📏 ${T('calHint')}`),
    btn('text accent', T('calGo'), T('calGo'), async () => { const ms = await st.calibrate(); app.toast(ms == null ? T('latFail') : `${T('latDone')}: ${ms.toFixed(0)} ms`, 5000); renderStation(app); }),
    btn('text', T('calLater'), T('calLater'), () => st.setGlobal('calSkip', true)));

  const head = h('div', { class: 'st-head' },
    btn('text', `← DAW`, T('back'), () => app.closeStation()),
    h('div', { class: 'st-box st-tempo' }, leds, bpmDown, bpm, bpmUp, tap),
    h('div', { class: 'st-box' }, rhythmBtn, rhythmSel),
    h('div', { class: 'st-box st-in' }, source, h('div', { class: 'meter', title: T('inLevel') }, inMeter), inGain, monitor),
    h('div', { class: 'spacer' }),
    all,
    btn('', '💾', T('memory'), () => memoryDialog(app)),
    btn('', '📤', T('toDaw'), () => sendToDaw(app)),
    btn('', '⚙', T('settings'), () => settingsDialog(app)),
    btn('', '❔', T('help'), () => helpDialog(app)));

  // ---- effects ----
  const fx = { in: [], tr: [] };
  const fxGroup = (name) => h('div', { class: `st-fxgroup st-fx-${name}` },
    h('h3', null, T(name === 'in' ? 'inputFx' : 'trackFx')),
    h('div', { class: 'st-slots' }, [0, 1, 2, 3].map((i) => {
      const nm = h('span', { class: 'nm' });
      const val = h('span', { class: 'val' });
      const set = (on) => st.setFx(name, i, { on });
      const pad = h('button', {
        class: 'st-fxbtn', data: { fx: `${name}${i}` },
        onpointerdown: (e) => {
          e.preventDefault();
          if (!st.s.fx[name][i].moment) return set(!st.fxOn[name][i]);
          set(true);
          drag(() => {}, () => set(false));
        },
        onclick: (e) => { if (e.detail === 0) set(!st.fxOn[name][i]); },
      }, h('b', null, 'ABCD'[i]), nm, val);
      const knob = h('input', { type: 'range', min: 0, max: 1, step: 0.005, oninput: () => st.setFx(name, i, { v: +knob.value }) });
      const pick = h('button', { class: 'btn st-fxpick', 'aria-label': `${T('fxType')} ${'ABCD'[i]}`, onclick: () => fxDialog(app, name, i) }, '▾');
      const el = h('div', { class: 'st-slot' }, pad, h('div', { class: 'st-slot-row' }, knob, pick));
      fx[name].push({ el, pad, nm, val, knob });
      return el;
    })));

  // ---- tracks ----
  const tracks = Array.from({ length: NTRACK }, (_, i) => {
    const ring = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    const bg = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    for (const c of [bg, ring]) { c.setAttribute('cx', 50); c.setAttribute('cy', 50); c.setAttribute('r', 46); }
    bg.setAttribute('class', 'bg');
    ring.setAttribute('class', 'fg');
    ring.setAttribute('stroke-dasharray', RING);
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 100 100');
    svg.append(bg, ring);
    const icon = h('span', { class: 'ico' });
    const label = h('span', { class: 'lbl' });
    const len = h('span', { class: 'len' });
    const next = h('div', { class: 'st-next' });
    const main = h('button', { class: 'st-main', data: { track: i }, ...press(() => st.press(i)) }, svg, icon, label, len);

    const holdBar = h('i', { class: 'hold' });
    let holdTimer = 0;
    const stop = h('button', {
      class: 'st-stop', 'aria-label': `${T('track')} ${i + 1} ${T('stopBtn')}`,
      onpointerdown: (e) => {
        e.preventDefault();
        st.stop(i);
        stop.classList.add('holding');
        holdTimer = setTimeout(() => { st.clear(i); stop.classList.remove('holding'); }, HOLD_MS);
        drag(() => {}, () => { clearTimeout(holdTimer); stop.classList.remove('holding'); });
      },
      onclick: (e) => { if (e.detail === 0) st.stop(i); },
    }, holdBar, h('span', null, '■'), h('small', null, T('holdClear')));

    const fill = h('i', { class: 'fill' });
    const peak = h('i', { class: 'peak' });
    const num = h('span', { class: 'num' });
    const fader = h('div', {
      class: 'st-fader', role: 'slider', tabIndex: 0, 'aria-label': `${T('track')} ${i + 1} ${T('level')}`, 'aria-valuemin': 0, 'aria-valuemax': 200,
      onpointerdown: (e) => {
        e.preventDefault();
        if (isDoubleClick(`st-fader-${i}`)) return st.setTrack(i, 'level', 1);
        const move = (ev) => {
          const r = fader.getBoundingClientRect();
          st.setTrack(i, 'level', Math.round(clamp(1 - (ev.clientY - r.top - 8) / (r.height - 16), 0, 1) * 200) / 100);
        };
        move(e);
        drag(move);
      },
      onkeydown: (e) => {
        const d = e.key === 'ArrowUp' ? 0.05 : e.key === 'ArrowDown' ? -0.05 : 0;
        if (d) { e.preventDefault(); st.setTrack(i, 'level', clamp(Math.round((st.s.tracks[i].level + d) * 100) / 100, 0, 2)); }
      },
    }, peak, fill, num);

    const fxSw = h('button', { class: 'btn text st-fxsw', 'aria-label': `${T('track')} ${i + 1} FX`, ...press(() => st.setTrack(i, 'fx', !st.s.tracks[i].fx)) }, 'FX');
    const undo = h('button', { class: 'btn st-undo', ...press(() => st.undo(i)) }, '↶');
    const gear = h('button', { class: 'btn', 'aria-label': `${T('track')} ${i + 1} ${T('trackSet')}`, onclick: () => trackDialog(app, i) }, '⚙');
    const flags = h('span', { class: 'flags' });
    const el = h('div', { class: 'st-track', style: `--c:${COLORS[i]}` },
      h('div', { class: 'st-thead' }, h('b', null, String(i + 1)), flags, h('div', { class: 'spacer' }), fxSw, undo, gear),
      h('div', { class: 'st-tbody' }, fader, h('div', { class: 'st-btns' }, main, next, stop)));
    return { el, ring, main, icon, label, len, next, stop, fill, peak, num, fader, fxSw, undo, flags };
  });

  const dlg = h('dialog', { id: 'st-dlg' });
  root.replaceChildren(head, micErr, calHint, h('div', { class: 'st-fx' }, fxGroup('in'), fxGroup('tr')), h('div', { class: 'st-tracks' }, tracks.map((t) => t.el)), dlg);
  ui = { root, T, leds: [...leds.children], bpm, bpmDown, bpmUp, tap, rhythmBtn, rhythmSel, source, inMeter, monitor, all, micErr, calHint, fx, tracks, dlg, lang: app.store.ui.lang, redraw: null };
}

const ICON = { empty: '●', wait: '●', rec: '●', play: '▶', dub: '●', stop: '▶' };

/** Bring the screen in line with the station's state (cheap: classes and text only). */
export function renderStation(app) {
  const st = app.station;
  if (!ui || ui.lang !== app.store.ui.lang) build(app);
  const { T } = ui;
  const s = st.s;
  const status = st.status;
  const locked = st.hasLoops;
  ui.bpmDown.disabled = ui.bpmUp.disabled = ui.tap.disabled = locked;
  ui.bpm.title = locked ? T('tempoLocked') : 'BPM';
  ui.bpm.classList.toggle('locked', locked);
  ui.rhythmBtn.classList.toggle('on', s.rhythm.on);
  ui.rhythmSel.value = s.rhythm.pat;
  ui.source.value = s.source;
  ui.monitor.classList.toggle('on', s.monitor);
  ui.micErr.hidden = !(st.micError && s.source === 'mic');
  ui.calHint.hidden = !(st.ready && !st.micError && s.source === 'mic' && s.latAuto == null && !s.calSkip);
  const busy = !!status?.tracks.some((t) => ['play', 'dub', 'rec', 'wait'].includes(t.state));
  ui.all.textContent = T(busy ? 'allStop' : 'allStart');
  ui.all.classList.toggle('busy', busy);

  for (const name of ['in', 'tr']) {
    s.fx[name].forEach((f, i) => {
      const u = ui.fx[name][i];
      const def = fxType(f.type);
      u.el.classList.toggle('on', st.fxOn[name][i]);
      u.el.classList.toggle('beat', def.kind === 'beat');
      u.pad.setAttribute('aria-pressed', String(st.fxOn[name][i]));
      u.pad.setAttribute('aria-label', `${name === 'in' ? 'INPUT' : 'TRACK'} FX ${'ABCD'[i]} ${def.name}`);
      u.nm.textContent = def.name + (def.subs ? ` ${def.subs[f.sub] || ''}` : '');
      u.val.textContent = def.fmt(f.v) + (f.moment ? ' ⏱' : '');
      if (document.activeElement !== u.knob) u.knob.value = f.v;
      u.knob.setAttribute('aria-label', `${def.name} ${'ABCD'[i]}`);
    });
  }

  ui.tracks.forEach((u, i) => {
    const t = status?.tracks[i] || { state: 'empty', len: 0 };
    const set = s.tracks[i];
    const state = t.state === 'play' && t.stopping ? 'stopping' : t.state;
    u.el.className = `st-track is-${state}${set.fx ? ' fx' : ''}`;
    u.icon.textContent = ICON[t.state];
    u.label.textContent = T(`s_${state}`);
    u.main.setAttribute('aria-label', `${T('track')} ${i + 1} ${T(`s_${state}`)}`);
    let hint = `n_${t.state}`;
    if (t.state === 'rec') hint = s.recAction === 'dub' ? 'n_rec_dub' : 'n_rec_play';
    if (t.state === 'play' && set.oneShot) hint = 'n_shot';
    u.next.textContent = T(hint);
    u.len.textContent = t.len && status.measure ? `${+(t.len / status.measure).toFixed(2)} ${T('bars')}` : '';
    u.fxSw.classList.toggle('on', set.fx);
    u.fxSw.setAttribute('aria-pressed', String(set.fx));
    u.undo.disabled = !t.alt || t.state === 'rec' || t.state === 'wait';
    u.undo.classList.toggle('redo', t.alt === 'redo');
    u.undo.setAttribute('aria-label', `${T('track')} ${i + 1} ${T(t.alt === 'redo' ? 'redo' : 'undo')}`);
    u.undo.textContent = t.alt === 'redo' ? '↷' : '↶';
    u.fill.style.height = `${(set.level / 2) * 100}%`;
    u.num.textContent = Math.round(set.level * 100);
    u.fader.setAttribute('aria-valuenow', Math.round(set.level * 100));
    u.flags.textContent = [set.reverse && '◀', set.oneShot && '1', set.speed === 0.5 && '½', set.speed === 2 && '×2', set.pan < -0.05 && 'L', set.pan > 0.05 && 'R'].filter(Boolean).join(' ');
  });
  ui.redraw?.();
}

/** Per-frame: loop rings, meters, tempo lights. */
export function tickStation(app) {
  const st = app.station;
  if (!ui) return;
  const status = st.status;
  const b = st.beatNow();
  ui.leds.forEach((el, k) => el.classList.toggle('on', !!b && b.beat === k));
  const bpm = st.bpm.toFixed(1);
  if (ui.bpm.textContent !== bpm) ui.bpm.textContent = bpm;
  if (!status) return;
  if (status !== ui.seen) {
    ui.seen = status;
    ui.inLv = Math.max(status.inPeak, (ui.inLv || 0) * 0.8);
    ui.inMeter.style.setProperty('--lv', Math.min(1, ui.inLv ** 0.5));
    ui.inMeter.classList.toggle('hot', ui.inLv > 0.98);
  }
  ui.tracks.forEach((u, i) => {
    const t = status.tracks[i];
    let p = 0;
    if (t.state === 'rec') {
      if (t.recEnd != null) p = (status.frame - t.origin) / (t.recEnd - t.origin);
      else {
        p = 1;
        const sec = `${((status.frame - t.origin) / sampleRateOf(st)).toFixed(1)} ${ui.T('sec')}`;
        if (u.len.textContent !== sec) u.len.textContent = sec;
      }
    } else if ((t.state === 'play' || t.state === 'dub') && t.len) p = t.pos / t.len;
    u.ring.setAttribute('stroke-dashoffset', RING * (1 - clamp(p, 0, 1)));
    u.lv = Math.max(t.peak, (u.lv || 0) * 0.85);
    u.peak.style.height = `${Math.min(1, u.lv ** 0.5) * 100}%`;
  });
}
const sampleRateOf = (st) => st.ctx?.sampleRate || 48000;

// ---- dialogs ----

function openDialog(app, draw) {
  const d = ui.dlg;
  const redraw = () => { if (d.open) d.replaceChildren(...draw().flat().filter(Boolean), h('form', { method: 'dialog', class: 'st-dlg-foot' }, h('button', { class: 'btn text accent' }, ui.T('close')))); };
  ui.redraw = null;
  if (!d.open) d.showModal();
  redraw();
  d.onclose = () => { ui.redraw = null; };
  return redraw;
}

const row = (label, control) => h('label', { class: 'st-row' }, h('span', null, label), control);
const choice = (value, options, onchange) => {
  const sel = h('select', { class: 'big', onchange: () => onchange(sel.value), value: String(value) }, options.map(([v, text]) => h('option', { value: String(v) }, text)));
  return sel;
};
const check = (value, onchange) => {
  const c = h('input', { type: 'checkbox', checked: !!value, onchange: () => onchange(c.checked) });
  return c;
};

function fxDialog(app, name, i) {
  const st = app.station;
  const { T } = ui;
  const ja = app.store.ui.lang === 'ja';
  const redraw = openDialog(app, () => {
    const f = st.s.fx[name][i];
    const def = fxType(f.type);
    return [
      h('h2', null, `${name === 'in' ? 'INPUT' : 'TRACK'} FX ${'ABCD'[i]} — ${T('fxType')}`),
      h('div', { class: 'st-fxgrid' }, st.chain(name).types().map((x) => h('button', {
        class: `st-fxopt ${x.id === f.type ? 'on' : ''} ${x.kind}`, data: { type: x.id },
        onclick: () => { st.setFx(name, i, { type: x.id }); redraw(); },
      }, h('b', null, x.name), ja && h('small', null, x.ja)))),
      def.subs && row(T('variation'), choice(f.sub, def.subs.map((n, k) => [k, n]), (v) => st.setFx(name, i, { sub: +v }))),
      row(T('moment'), check(f.moment, (v) => st.setFx(name, i, { moment: v }))),
    ];
  });
}

function trackDialog(app, i) {
  const st = app.station;
  const { T } = ui;
  const redraw = openDialog(app, () => {
    const t = st.s.tracks[i];
    const set = (key, conv = (v) => v) => (v) => { st.setTrack(i, key, conv(v)); };
    const pan = h('input', { type: 'range', min: -1, max: 1, step: 0.05, value: t.pan, oninput: () => st.setTrack(i, 'pan', +pan.value) });
    return [
      h('h2', null, `${T('track')} ${i + 1} — ${T('trackSet')}`),
      row(T('reverse'), check(t.reverse, set('reverse'))),
      row(T('oneShot'), check(t.oneShot, set('oneShot'))),
      row(T('pan'), pan),
      row(T('speed'), choice(t.speed, [[0.5, T('half')], [1, T('normal')], [2, T('double')]], set('speed', Number))),
      row(T('measure'), choice(t.measure, [['free', T('free')], ['auto', T('auto')], [1, '1'], [2, '2'], [4, '4'], [8, '8'], [16, '16']], set('measure', (v) => (v === 'free' || v === 'auto' ? v : +v)))),
      row(T('dubMode'), choice(t.dubMode, [['overdub', T('overdub')], ['replace1', T('replace1')], ['replace2', T('replace2')]], set('dubMode'))),
      row(T('startMode'), choice(t.startMode, [['immediate', T('immediate')], ['fade', T('fade')]], set('startMode'))),
      row(T('stopMode'), choice(t.stopMode, [['immediate', T('immediate')], ['fade', T('fade')], ['loop', T('loopEnd')]], set('stopMode'))),
      h('button', { class: 'btn text danger', onclick: () => { st.clear(i); ui.dlg.close(); } }, `🗑 ${T('clear')}`),
    ];
  });
  ui.redraw = null;
  return redraw;
}

function settingsDialog(app) {
  const st = app.station;
  const { T } = ui;
  let note = '';
  const redraw = openDialog(app, () => {
    const s = st.s;
    const sens = h('input', { type: 'range', min: 0.005, max: 0.3, step: 0.005, value: s.autoSens, oninput: () => st.setGlobal('autoSens', +sens.value) });
    const trim = h('input', { type: 'range', min: -150, max: 300, step: 1, value: s.latTrim, oninput: () => { st.setGlobal('latTrim', +trim.value); now.textContent = latText(); } });
    const latText = () => `${T('latNow')}: ${Math.round(st.latency().total)} ms${s.latAuto != null ? ` (${T('latDone')} ${s.latAuto} ms)` : ''}`;
    const now = h('div', { class: 'dim' }, latText());
    const rvol = h('input', { type: 'range', min: 0, max: 1.2, step: 0.01, value: s.rhythm.vol, oninput: () => st.setRhythm({ vol: +rvol.value }) });
    return [
      h('h2', null, T('settings')),
      row(T('recAction'), choice(s.recAction, [['play', T('raPlay')], ['dub', T('raDub')]], (v) => st.setGlobal('recAction', v))),
      row(T('quantize'), choice(s.quantize, [['measure', T('qMeasure')], ['off', T('qOff')]], (v) => st.setGlobal('quantize', v))),
      row(T('autoRec'), check(s.autoRec, (v) => st.setGlobal('autoRec', v))),
      row(T('autoSens'), sens),
      row(T('bounce'), check(s.bounce, (v) => st.setGlobal('bounce', v))),
      row(T('rhythmVol'), rvol),
      h('h3', null, T('latency')),
      now,
      h('div', { class: 'st-row' },
        h('button', { class: 'btn text', id: 'st-cal', onclick: async () => { note = '…'; redraw(); const ms = await st.calibrate(); note = ms == null ? T('latFail') : `${T('latDone')}: ${ms.toFixed(1)} ms`; redraw(); } }, `📏 ${T('latAuto')}`),
        s.latAuto != null && h('button', { class: 'btn text', onclick: () => { st.setGlobal('latAuto', null); note = ''; redraw(); } }, T('latReset'))),
      h('div', { class: 'dim' }, note || T('latAutoHint')),
      row(`${T('latTrim')} (${s.latTrim} ms)`, trim),
      h('button', { class: 'btn text', onclick: () => { st.releaseMic(); st.micError = 'released'; renderStation(app); } }, `🎤 ${T('releaseMic')}`),
    ];
  });
}

function memoryDialog(app) {
  const st = app.station;
  const { T } = ui;
  const redraw = openDialog(app, () => {
    const list = st.memoryList();
    return [
      h('h2', null, T('memory')),
      h('div', { class: 'st-mems' }, Array.from({ length: MEMORIES }, (_, n) => {
        const m = list[n];
        return h('div', { class: 'st-mem' },
          h('b', null, String(n + 1)),
          h('span', { class: 'dim' }, m ? `${m.tracks} ${T('memTracks')} · ${m.bpm} BPM · ${new Date(m.saved).toLocaleString()}` : T('memEmpty')),
          h('button', { class: 'btn text', onclick: async () => { await st.saveMemory(n); app.toast(T('memSaved')); redraw(); } }, T('memSave')),
          h('button', { class: 'btn text', disabled: !m, onclick: async () => { const ok = await st.loadMemory(n); app.toast(T(ok ? 'memLoaded' : 'memBad')); if (ok) ui.dlg.close(); } }, T('memLoad')));
      })),
    ];
  });
}

function helpDialog(app) {
  const { T } = ui;
  openDialog(app, () => [
    h('h2', null, T('help')),
    h('table', null, T('helpBody').map(([k, v]) => h('tr', null, h('td', null, h('b', null, k)), h('td', null, v)))),
  ]);
}

/** Put every loop on its own audio track at bar 1 and set the song tempo to the loops' tempo. */
async function sendToDaw(app) {
  const st = app.station;
  const { T } = ui;
  if (!st.hasLoops) return app.toast(T('nothing'));
  const d = await st.dump();
  const p = app.store.project;
  p.bpm = clamp(Math.round(d.bpm), 20, 300);
  app.store.commit();
  for (let i = 0; i < d.tracks.length; i++) {
    const t = d.tracks[i];
    if (!t) continue;
    const name = `Loop ${i + 1}`;
    await app.importAudio(encodeWav([t.l, t.r], d.sr), `${name}.wav`, 'audio/wav', 0, app.addTrack('audio', name));
  }
  app.toast(T('sent'));
}

export const stationLabel = (lang) => (L[lang] || L.en).open;

/** Keyboard: 1-5 track buttons, QWERT stop, space all. Returns true when the key was used. */
export function stationKey(app, e) {
  if (ui?.dlg.open || e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return false;
  const st = app.station;
  const n = '12345'.indexOf(e.key);
  const q = 'qwert'.indexOf(e.key.toLowerCase());
  if (e.key.length === 1 && n >= 0) st.press(n);
  else if (e.key.length === 1 && q >= 0) st.stop(q);
  else if (e.key === ' ') st.all();
  else if (e.key === 'Escape') app.closeStation();
  else return false;
  e.preventDefault();
  return true;
}
