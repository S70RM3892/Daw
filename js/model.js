// Project data model. Pure functions only (no DOM / Web Audio) so it runs under node for tests.
// All musical times are in beats (quarter notes); the time signature is fixed at 4/4 for now.
import { uid } from './util.js';

export const FORMAT_VERSION = 1;

// Listed top-to-bottom as shown in the drum editor.
export const DRUMS = [
  { pitch: 49, name: 'Crash' },
  { pitch: 46, name: 'Open Hat' },
  { pitch: 42, name: 'Closed Hat' },
  { pitch: 56, name: 'Cowbell' },
  { pitch: 50, name: 'High Tom' },
  { pitch: 45, name: 'Low Tom' },
  { pitch: 39, name: 'Clap' },
  { pitch: 37, name: 'Rim' },
  { pitch: 38, name: 'Snare' },
  { pitch: 36, name: 'Kick' },
];

export const TRACK_TYPES = ['synth', 'gm', 'drums', 'audio'];

/** True if any track needs the sampled (SoundFont) instruments. */
export function usesSoundFont(p) {
  return p.tracks.some((t) => t.type === 'gm' || (t.type === 'drums' && t.kit !== 'synth'));
}

export const WAVES = ['sine', 'triangle', 'sawtooth', 'square'];

export const SYNTH_PRESETS = {
  Lead: { osc1: 'sawtooth', osc2: 'square', osc2Oct: 0, detune: 8, mix: 0.4, cutoff: 2400, res: 3, envAmt: 2, a: 0.005, d: 0.2, s: 0.6, r: 0.15, unison: 1, spread: 20 },
  Pad: { osc1: 'sawtooth', osc2: 'sawtooth', osc2Oct: 0, detune: 14, mix: 0.5, cutoff: 1400, res: 1, envAmt: 1, a: 0.35, d: 0.6, s: 0.8, r: 0.9, unison: 1, spread: 20 },
  Bass: { osc1: 'sawtooth', osc2: 'square', osc2Oct: -1, detune: 0, mix: 0.5, cutoff: 500, res: 5, envAmt: 2.5, a: 0.003, d: 0.18, s: 0.5, r: 0.08, unison: 1, spread: 20 },
  Pluck: { osc1: 'square', osc2: 'sawtooth', osc2Oct: 0, detune: 6, mix: 0.5, cutoff: 900, res: 2, envAmt: 3.5, a: 0.002, d: 0.15, s: 0, r: 0.12, unison: 1, spread: 20 },
  Keys: { osc1: 'triangle', osc2: 'sine', osc2Oct: 1, detune: 0, mix: 0.3, cutoff: 3000, res: 0.7, envAmt: 1, a: 0.004, d: 0.5, s: 0.3, r: 0.25, unison: 1, spread: 20 },
  Super: { osc1: 'sawtooth', osc2: 'sawtooth', osc2Oct: -1, detune: 0, mix: 0.25, cutoff: 5200, res: 0.8, envAmt: 0.6, a: 0.01, d: 0.4, s: 0.85, r: 0.35, unison: 7, spread: 28 },
  Organ: { osc1: 'sine', osc2: 'sine', osc2Oct: 1, detune: 0, mix: 0.4, cutoff: 6000, res: 0.5, envAmt: 0, a: 0.01, d: 0.1, s: 1, r: 0.06, unison: 1, spread: 20 },
};

export const TRACK_COLORS = ['#5b9cff', '#ff7a59', '#49d39a', '#f5c451', '#c77dff', '#ff6fa3', '#4fd1e0', '#a3d95b'];

export function newTrack(type, index = 0, name) {
  const defaults = { synth: 'Synth', gm: 'Instrument', drums: 'Drums', audio: 'Audio' };
  return {
    id: uid(),
    type, // 'synth' | 'gm' (sampled General MIDI instrument) | 'drums' | 'audio'
    name: name || `${defaults[type]} ${index + 1}`,
    color: TRACK_COLORS[index % TRACK_COLORS.length],
    volume: 0.8,
    pan: 0,
    mute: false,
    solo: false,
    synth: { ...SYNTH_PRESETS.Lead },
    gm: { program: 0 }, // GM program number, used by 'gm' tracks
    kit: 'synth', // drums: 'synth' or a GM drum-kit program number (0 = Standard)
    fx: { eq: { low: 0, mid: 0, high: 0 }, delay: { mix: 0, time: 0.75, feedback: 0.35 }, reverb: 0, chorus: 0, drive: 0 },
    clips: [],
  };
}

export function newClip(start, length, name = '') {
  return { id: uid(), name, start, length, notes: [] };
}

export function newNote(pitch, start, length, vel = 0.8) {
  return { id: uid(), pitch, start, length, vel };
}

export function newProject() {
  return {
    version: FORMAT_VERSION,
    name: 'Untitled',
    bpm: 120,
    masterVolume: 0.8,
    loop: { on: false, start: 0, end: 16 },
    tracks: [],
  };
}

/** Fader position (0..1) to linear gain. 0.8 is unity. */
export const faderGain = (v) => (v * v) / 0.64;

export function projectEnd(p) {
  let end = 0;
  for (const tr of p.tracks) for (const c of tr.clips) end = Math.max(end, c.start + c.length);
  return end;
}

/** A track is silent if muted, or if another track is soloed and this one is not. */
export function isAudible(p, tr) {
  const anySolo = p.tracks.some((t) => t.solo);
  return !tr.mute && (!anySolo || tr.solo);
}

/**
 * Everything that starts in the half-open beat window [a, b).
 * Notes starting past their clip's end are skipped; notes that overhang are trimmed to it.
 */
export function eventsInWindow(p, a, b) {
  const out = [];
  for (const tr of p.tracks) {
    for (const c of tr.clips) {
      if (c.start >= b || c.start + c.length <= a) continue;
      if (tr.type === 'audio') {
        if (c.start >= a) out.push({ kind: 'audio', trackId: tr.id, clip: c, beat: c.start });
        continue;
      }
      for (const n of c.notes) {
        if (n.start < 0 || n.start >= c.length) continue;
        const beat = c.start + n.start;
        if (beat < a || beat >= b) continue;
        out.push({ kind: 'note', trackId: tr.id, pitch: n.pitch, vel: n.vel, beat, length: Math.min(n.length, c.length - n.start) });
      }
    }
  }
  return out;
}

/** Audio clips already sounding at `beat` (needed when playback starts mid-clip). */
export function audioClipsAt(p, beat) {
  const out = [];
  for (const tr of p.tracks) {
    if (tr.type !== 'audio') continue;
    for (const c of tr.clips) if (c.start < beat && beat < c.start + c.length) out.push({ trackId: tr.id, clip: c });
  }
  return out;
}

/** Accepts anything parsed from storage / a file and returns a usable project or throws. */
export function normalizeProject(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.tracks)) throw new Error('Not a project file');
  if (raw.version > FORMAT_VERSION) throw new Error('Project was made with a newer version');
  const p = { ...newProject(), ...raw };
  p.bpm = Math.min(300, Math.max(20, Number(p.bpm) || 120));
  p.loop = { ...newProject().loop, ...(raw.loop || {}) };
  p.tracks = raw.tracks.map((t, i) => {
    const base = newTrack(TRACK_TYPES.includes(t.type) ? t.type : 'synth', i);
    const tr = { ...base, ...t, type: base.type };
    tr.synth = { ...base.synth, ...(t.synth || {}) };
    tr.gm = { program: Math.min(127, Math.max(0, Number(t.gm?.program) || 0)) };
    tr.kit = typeof t.kit === 'number' ? t.kit : 'synth';
    tr.fx = {
      eq: { ...base.fx.eq, ...(t.fx?.eq || {}) },
      delay: { ...base.fx.delay, ...(t.fx?.delay || {}) },
      reverb: Number(t.fx?.reverb) || 0,
      chorus: Number(t.fx?.chorus) || 0,
      drive: Number(t.fx?.drive) || 0,
    };
    tr.clips = (t.clips || []).map((c) => ({ ...newClip(0, 4), ...c, notes: (c.notes || []).map((n) => ({ ...newNote(60, 0, 1), ...n })) }));
    return tr;
  });
  return p;
}
