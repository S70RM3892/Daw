export const uid = () => Math.random().toString(36).slice(2, 10);
export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const midiToFreq = (m) => 440 * 2 ** ((m - 69) / 12);
export const snapTo = (v, g) => Math.round(v / g) * g;

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const noteName = (m) => NAMES[m % 12] + (Math.floor(m / 12) - 1);
export const isBlackKey = (m) => [1, 3, 6, 8, 10].includes(m % 12);

/** "bar.beat.sixteenth" (1-based), 4/4. */
export function formatPosition(beat) {
  const b = Math.max(0, beat);
  const bar = Math.floor(b / 4) + 1;
  const bt = Math.floor(b % 4) + 1;
  const six = Math.floor((b % 1) * 4) + 1;
  return `${bar}.${bt}.${six}`;
}

export function formatDb(gain) {
  if (gain <= 0.0001) return '-∞ dB';
  const db = 20 * Math.log10(gain);
  return `${db >= 0 ? '+' : ''}${db.toFixed(1)} dB`;
}
