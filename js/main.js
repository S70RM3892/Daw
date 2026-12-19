import { Store } from './store.js';
import { Engine, renderProject, audioBufferToWav } from './audio/engine.js';
import { storage, bytesToBase64, base64ToBytes, download } from './storage.js';
import { newProject, newTrack, newClip, normalizeProject, projectEnd, DRUMS } from './model.js';
import { demoProject } from './demo.js';
import { makeT, detectLang } from './i18n.js';
import { uid, clamp, snapTo, formatPosition } from './util.js';
import { h } from './ui/dom.js';
import { renderTopbar } from './ui/topbar.js';
import { renderArrange, HEAD_W } from './ui/arrange.js';
import { renderPianoRoll } from './ui/pianoroll.js';
import { renderDevice } from './ui/device.js';

function loadInitial() {
  try {
    const saved = storage.loadProject();
    if (saved) return normalizeProject(saved);
  } catch (err) {
    console.warn('Saved project was unreadable, starting from the demo', err);
  }
  return demoProject();
}

const store = new Store(loadInitial(), { lang: detectLang() });
const engine = new Engine(store);
const $ = (id) => document.getElementById(id);

const app = {
  store,
  engine,
  t: makeT(() => store.ui.lang),
  el: { top: $('top'), arr: $('arr'), device: $('device'), editor: $('editor'), meters: new Map() },
  rec: null,
  midiOn: false,

  render() {
    if (app._raf) return;
    app._raf = requestAnimationFrame(() => {
      app._raf = 0;
      renderTopbar(app);
      renderArrange(app);
      renderDevice(app);
      renderPianoRoll(app);
    });
  },

  toast(msg, ms = 2600) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(app._toast);
    app._toast = setTimeout(() => el.classList.remove('show'), ms);
  },

  togglePlay() {
    if (app.rec) app.toggleRecord();
    else engine.toggle();
  },

  zoom(f) {
    store.ui.ppb = clamp(store.ui.ppb * f, 5, 128);
    store.uiChanged();
  },

  focusEditor() {
    $('editor').scrollIntoView({ block: 'nearest' });
  },

  setLang(lang) {
    store.ui.lang = lang;
    localStorage.setItem('daw.lang', lang);
    document.documentElement.lang = lang;
    app.render();
  },

  // ---- tracks ----

  addTrack(type, name) {
    const tr = newTrack(type, store.project.tracks.length, name);
    store.project.tracks.push(tr);
    store.ui.selTrack = tr.id;
    store.ui.selClip = null;
    store.commit();
    return tr;
  },

  deleteTrack(tr) {
    if (tr.clips.length && !confirm(app.t('confirmDeleteTrack'))) return;
    const tracks = store.project.tracks;
    const i = tracks.indexOf(tr);
    tracks.splice(i, 1);
    if (store.ui.selTrack === tr.id) store.ui.selTrack = tracks[Math.min(i, tracks.length - 1)]?.id ?? null;
    store.commit();
  },

  // ---- project files ----

  newProject() {
    if (!confirm(app.t('confirmNew'))) return;
    engine.stop();
    engine.position = 0;
    const p = newProject();
    p.tracks.push(newTrack('synth', 0), newTrack('drums', 1));
    store.load(p);
  },

  loadDemo() {
    if (!confirm(app.t('confirmDemo'))) return;
    engine.stop();
    engine.position = 0;
    store.load(demoProject());
  },

  async saveFile() {
    const audio = {};
    for (const id of usedBuffers(store.project)) {
      const rec = await storage.getAudio(id).catch(() => null);
      if (rec) audio[id] = { name: rec.name, type: rec.type, data: bytesToBase64(rec.data) };
    }
    const file = { format: 'daw-project', version: 1, project: store.project, audio };
    download(new Blob([JSON.stringify(file)], { type: 'application/json' }), `${safeName(store.project.name)}.dawproj.json`);
    app.toast(app.t('saved'));
  },

  openFile() {
    $('proj-file').click();
  },

  async openProjectFile(file) {
    try {
      const data = JSON.parse(await file.text());
      const project = normalizeProject(data.format === 'daw-project' ? data.project : data);
      for (const [id, rec] of Object.entries(data.audio || {})) {
        const bytes = base64ToBytes(rec.data);
        await storage.putAudio(id, { name: rec.name, type: rec.type, data: bytes });
        engine.addBuffer(id, await engine.decode(bytes.slice(0)));
      }
      engine.stop();
      engine.position = 0;
      if (project.name === 'Untitled') project.name = file.name.replace(/(\.dawproj)?\.json$/i, '');
      store.load(project);
    } catch (err) {
      console.error(err);
      app.toast(`${app.t('loadFailed')}: ${err.message}`, 5000);
    }
  },

  async exportWav() {
    if (projectEnd(store.project) <= 0) return app.toast(app.t('nothingToExport'));
    app.toast(app.t('rendering'), 60000);
    try {
      const buffer = await renderProject(store.project, engine.buffers);
      download(new Blob([audioBufferToWav(buffer)], { type: 'audio/wav' }), `${safeName(store.project.name)}.wav`);
      app.toast(app.t('exported'));
    } catch (err) {
      console.error(err);
      app.toast(String(err.message || err), 5000);
    }
  },

  // ---- audio import / recording ----

  pickAudio() {
    $('audio-file').click();
  },

  /** Decode bytes, keep them for reloads, and drop a clip on an audio track. */
  async importAudio(bytes, name, type, startBeat, track) {
    let buffer;
    try {
      buffer = await engine.decode(bytes.slice(0));
    } catch {
      app.toast(`${app.t('decodeFailed')}: ${name}`, 5000);
      return null;
    }
    const id = uid();
    engine.addBuffer(id, buffer);
    await storage.putAudio(id, { name, type, data: bytes }).catch((err) => console.warn('Could not store audio', err));
    const sel = store.track(store.ui.selTrack);
    const tr = track || (sel?.type === 'audio' ? sel : app.addTrack('audio', name.replace(/\.[^.]+$/, '').slice(0, 24)));
    const clip = { ...newClip(startBeat, (buffer.duration * store.project.bpm) / 60, name), bufferId: id, offset: 0 };
    delete clip.notes;
    clip.notes = [];
    tr.clips.push(clip);
    store.ui.selTrack = tr.id;
    store.ui.selClip = clip.id;
    store.commit();
    return clip;
  },

  async importFiles(files) {
    let at = snapTo(engine.currentBeat(), 1);
    for (const file of files) {
      if (/\.json$/i.test(file.name)) { await app.openProjectFile(file); continue; }
      const clip = await app.importAudio(await file.arrayBuffer(), file.name, file.type, at);
      if (clip) at = Math.ceil(clip.start + clip.length);
    }
  },

  async toggleRecord() {
    if (app.rec) {
      app.rec.recorder.stop();
      return;
    }
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    } catch (err) {
      app.toast(`${app.t('micDenied')}: ${err.message}`, 5000);
      return;
    }
    engine.ensure();
    const sel = store.track(store.ui.selTrack);
    const track = sel?.type === 'audio' ? sel : app.addTrack('audio', 'Mic');
    const recorder = new MediaRecorder(stream);
    const chunks = [];
    const startBeat = engine.currentBeat();
    recorder.ondataavailable = (e) => chunks.push(e.data);
    recorder.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      engine.stop();
      app.rec = null;
      const blob = new Blob(chunks, { type: recorder.mimeType });
      await app.importAudio(await blob.arrayBuffer(), `Rec ${new Date().toLocaleTimeString()}`, blob.type, startBeat, track);
      app.render();
    };
    recorder.start();
    app.rec = { recorder };
    engine.play();
    app.toast(app.t('recording'), 4000);
    app.render();
  },

  // ---- MIDI ----

  async connectMidi() {
    if (!navigator.requestMIDIAccess) return app.toast(app.t('midiUnsupported'));
    try {
      const access = await navigator.requestMIDIAccess();
      const held = new Map();
      const bind = () => {
        let n = 0;
        for (const input of access.inputs.values()) {
          n++;
          input.onmidimessage = ({ data }) => {
            const cmd = data[0] & 0xf0;
            if (cmd === 0x90 && data[2] > 0) {
              const id = store.ui.selTrack;
              held.set(data[1], id);
              engine.liveOn(id, data[1], data[2] / 127);
            } else if (cmd === 0x80 || cmd === 0x90) {
              engine.liveOff(held.get(data[1]), data[1]);
              held.delete(data[1]);
            }
          };
        }
        return n;
      };
      access.onstatechange = bind;
      app.midiOn = bind() > 0;
      app.toast(app.t(app.midiOn ? 'midiOk' : 'midiNone'));
      app.render();
    } catch (err) {
      app.toast(String(err.message || err), 5000);
    }
  },

  showHelp() {
    const dlg = $('help');
    dlg.replaceChildren(
      h('h2', null, app.t('helpTitle')),
      h('table', null, app.t('helpBody').map(([k, v]) => h('tr', null, h('td', null, h('kbd', null, k)), h('td', null, v)))),
      h('form', { method: 'dialog' }, h('button', { class: 'btn text accent' }, app.t('close'))));
    dlg.showModal();
  },
};

const safeName = (s) => (s || 'project').replace(/[^\w\-. ぁ-んァ-ヶ一-龠]/g, '_');

function usedBuffers(p) {
  const ids = new Set();
  for (const tr of p.tracks) for (const c of tr.clips) if (c.bufferId) ids.add(c.bufferId);
  return ids;
}

async function loadMissingBuffers() {
  let loaded = false;
  for (const id of usedBuffers(store.project)) {
    if (engine.buffers.has(id)) continue;
    try {
      const rec = await storage.getAudio(id);
      if (!rec) continue;
      engine.addBuffer(id, await engine.decode(rec.data.slice(0)));
      loaded = true;
    } catch (err) {
      console.warn('Audio for clip is missing', id, err);
    }
  }
  if (loaded) app.render();
}

// ---- wiring ----

let saveTimer = 0;
let warned = false;
function saveNow() {
  clearTimeout(saveTimer);
  saveTimer = 0;
  try {
    storage.saveProject(store.project);
  } catch (err) {
    if (!warned) app.toast(app.t('storageFull'), 6000);
    warned = true;
  }
}

store.on((kind) => {
  engine.sync();
  if (kind === 'commit') {
    if (!saveTimer) saveTimer = setTimeout(saveNow, 400);
    loadMissingBuffers();
  }
  app.render();
});
engine.onState = () => app.render();
window.addEventListener('pagehide', () => { if (saveTimer) saveNow(); });
document.addEventListener('visibilitychange', () => { if (document.hidden && saveTimer) saveNow(); });

$('audio-file').addEventListener('change', (e) => { app.importFiles([...e.target.files]); e.target.value = ''; });
$('proj-file').addEventListener('change', (e) => { if (e.target.files[0]) app.openProjectFile(e.target.files[0]); e.target.value = ''; });
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => { e.preventDefault(); if (e.dataTransfer?.files.length) app.importFiles([...e.dataTransfer.files]); });

// Keep keyboard focus off buttons so Space always means play/stop.
document.addEventListener('click', (e) => e.target.closest?.('button')?.blur());

$('arr').addEventListener('wheel', (e) => {
  if (!(e.ctrlKey || e.metaKey)) return;
  e.preventDefault();
  app.zoom(e.deltaY < 0 ? 1.15 : 1 / 1.15);
}, { passive: false });

// Computer keyboard as a piano: home row = white keys, row above = black keys.
const NOTE_KEYS = { KeyA: 0, KeyW: 1, KeyS: 2, KeyE: 3, KeyD: 4, KeyF: 5, KeyT: 6, KeyG: 7, KeyY: 8, KeyH: 9, KeyU: 10, KeyJ: 11, KeyK: 12, KeyO: 13, KeyL: 14 };
const DRUM_KEYS = { KeyA: 36, KeyS: 38, KeyD: 42, KeyF: 46, KeyG: 39, KeyH: 45, KeyJ: 50, KeyK: 49, KeyW: 37, KeyE: 56 };
let octave = 0;
const heldKeys = new Map();

function deleteSelection() {
  const ui = store.ui;
  const found = store.findClip(ui.selClip);
  if (!found) return;
  if (ui.selNotes.size) {
    found.clip.notes = found.clip.notes.filter((n) => !ui.selNotes.has(n.id));
    ui.selNotes.clear();
  } else {
    found.track.clips.splice(found.track.clips.indexOf(found.clip), 1);
    ui.selClip = null;
  }
  store.commit();
}

function duplicateClip() {
  const found = store.findClip(store.ui.selClip);
  if (!found) return;
  const copy = JSON.parse(JSON.stringify(found.clip));
  copy.id = uid();
  copy.start = found.clip.start + found.clip.length;
  for (const n of copy.notes) n.id = uid();
  found.track.clips.push(copy);
  store.ui.selClip = copy.id;
  store.ui.selNotes.clear();
  store.commit();
}

function nudgeNotes(dx, dy) {
  const ui = store.ui;
  const found = store.findClip(ui.selClip);
  if (!found || !ui.selNotes.size) return false;
  const rows = found.track.type === 'drums' ? DRUMS.map((d) => d.pitch) : null;
  for (const n of found.clip.notes) {
    if (!ui.selNotes.has(n.id)) continue;
    n.start = clamp(n.start + dx * ui.snap, 0, Math.max(0, found.clip.length - ui.snap / 2));
    if (rows) n.pitch = rows[clamp(rows.indexOf(n.pitch) - dy, 0, rows.length - 1)];
    else n.pitch = clamp(n.pitch + dy, 24, 108);
  }
  store.commit();
  return true;
}

window.addEventListener('keydown', (e) => {
  const el = e.target;
  if ((el.tagName === 'INPUT' && el.type !== 'range') || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA' || $('help').open) return;
  const mod = e.ctrlKey || e.metaKey;
  const key = e.key.toLowerCase();

  if (mod) {
    if (key === 'z') { e.preventDefault(); e.shiftKey ? store.redo() : store.undo(); }
    else if (key === 'y') { e.preventDefault(); store.redo(); }
    else if (key === 's') { e.preventDefault(); app.saveFile(); }
    else if (key === 'd') { e.preventDefault(); duplicateClip(); }
    else if (key === 'a') {
      const found = store.findClip(store.ui.selClip);
      if (found) { e.preventDefault(); found.clip.notes.forEach((n) => store.ui.selNotes.add(n.id)); store.uiChanged(); }
    }
    return;
  }
  if (e.altKey) return;

  if (e.code === 'Space') { e.preventDefault(); app.togglePlay(); return; }
  if (e.key === 'Home') { e.preventDefault(); engine.seek(0); return; }
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteSelection(); return; }
  if (e.key.startsWith('Arrow') && el.type !== 'range') {
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
    if (nudgeNotes(d[0], d[1])) e.preventDefault();
    return;
  }
  if (e.code === 'KeyZ') { octave = clamp(octave - 1, -3, 3); return; }
  if (e.code === 'KeyX') { octave = clamp(octave + 1, -3, 3); return; }

  const tr = store.track(store.ui.selTrack);
  if (!tr || tr.type === 'audio' || e.repeat || heldKeys.has(e.code)) return;
  const pitch = tr.type === 'drums' ? DRUM_KEYS[e.code] : e.code in NOTE_KEYS ? 60 + octave * 12 + NOTE_KEYS[e.code] : undefined;
  if (pitch == null) return;
  heldKeys.set(e.code, { id: tr.id, pitch });
  engine.liveOn(tr.id, pitch, 0.8);
});

window.addEventListener('keyup', (e) => {
  const held = heldKeys.get(e.code);
  if (!held) return;
  heldKeys.delete(e.code);
  engine.liveOff(held.id, held.pitch);
});
window.addEventListener('blur', () => {
  for (const held of heldKeys.values()) engine.liveOff(held.id, held.pitch);
  heldKeys.clear();
});

// ---- per-frame: playhead, position readout, meters ----

const levels = new Map();
function setMeter(el, id) {
  if (!el) return;
  const prev = levels.get(id) || 0;
  const lv = Math.max(engine.level(id), prev * 0.88);
  levels.set(id, lv);
  const dbv = lv > 0.0005 ? 20 * Math.log10(lv) : -60;
  el.style.width = `${clamp((dbv + 54) / 54, 0, 1) * 100}%`;
  el.classList.toggle('hot', lv > 0.98);
}

function frame() {
  requestAnimationFrame(frame);
  const beat = engine.currentBeat();
  const ppb = store.ui.ppb;
  const { playhead, prPlayhead, pos, arr } = app.el;
  if (pos) pos.textContent = formatPosition(beat);
  if (playhead) {
    const x = HEAD_W + beat * ppb;
    playhead.style.transform = `translateX(${x}px)`;
    if (engine.playing && (x > arr.scrollLeft + arr.clientWidth - 30 || x < arr.scrollLeft + HEAD_W)) arr.scrollLeft = x - HEAD_W - 40;
  }
  if (prPlayhead) {
    const d = prPlayhead.dataset;
    const rel = beat - +d.clipStart;
    const visible = rel >= 0 && rel * +d.ppb <= prPlayhead.parentElement.clientWidth - +d.left;
    prPlayhead.style.display = visible ? '' : 'none';
    prPlayhead.style.transform = `translateX(${+d.left + rel * +d.ppb}px)`;
  }
  if (engine.graph) {
    for (const [id, el] of app.el.meters) setMeter(el, id);
    setMeter(app.el.masterMeter, null);
  }
  // Stop at the end of the song (unless looping or recording).
  const p = store.project;
  if (engine.playing && !app.rec && !(p.loop.on && beat < p.loop.end) && beat > projectEnd(p) + 4) {
    engine.stop();
    engine.position = 0;
    app.render();
  }
}

document.documentElement.lang = store.ui.lang;
app.render();
requestAnimationFrame(frame);
loadMissingBuffers();
window.__daw = app; // handy for debugging and the e2e test

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
