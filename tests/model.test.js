import test from 'node:test';
import assert from 'node:assert/strict';
import { newProject, newTrack, newClip, newNote, eventsInWindow, audioClipsAt, projectEnd, isAudible, normalizeProject, faderGain } from '../js/model.js';
import { demoProject } from '../js/demo.js';
import { Store } from '../js/store.js';
import { encodeWav } from '../js/audio/wav.js';
import { formatPosition } from '../js/util.js';

function song() {
  const p = newProject();
  const tr = newTrack('synth', 0);
  const c = newClip(4, 4);
  c.notes.push(newNote(60, 0, 1), newNote(62, 3.5, 2), newNote(64, 4, 1));
  tr.clips.push(c);
  p.tracks.push(tr);
  return { p, tr, c };
}

test('eventsInWindow uses a half-open window and absolute beats', () => {
  const { p } = song();
  assert.deepEqual(eventsInWindow(p, 0, 4), []);
  assert.deepEqual(eventsInWindow(p, 4, 4.5).map((e) => e.pitch), [60]);
  assert.deepEqual(eventsInWindow(p, 4.5, 7.5).map((e) => e.pitch), []);
  assert.equal(eventsInWindow(p, 7.5, 8)[0].beat, 7.5);
});

test('notes are trimmed to the clip and dropped past its end', () => {
  const { p } = song();
  const evs = eventsInWindow(p, 0, 100);
  assert.deepEqual(evs.map((e) => e.pitch), [60, 62]);
  assert.equal(evs[1].length, 0.5);
});

test('consecutive windows never duplicate or lose events', () => {
  const p = demoProject();
  const all = eventsInWindow(p, 0, projectEnd(p)).length;
  let n = 0;
  for (let a = 0; a < projectEnd(p); a += 0.37) n += eventsInWindow(p, a, Math.min(projectEnd(p), a + 0.37)).length;
  assert.equal(n, all);
  assert.ok(all > 100);
});

test('audio clips: start events and mid-clip lookup', () => {
  const p = newProject();
  const tr = newTrack('audio', 0);
  tr.clips.push({ ...newClip(2, 8), bufferId: 'x' });
  p.tracks.push(tr);
  assert.equal(eventsInWindow(p, 0, 4)[0].kind, 'audio');
  assert.equal(eventsInWindow(p, 4, 8).length, 0);
  assert.equal(audioClipsAt(p, 5).length, 1);
  assert.equal(audioClipsAt(p, 2).length, 0);
  assert.equal(audioClipsAt(p, 10).length, 0);
});

test('solo and mute', () => {
  const p = demoProject();
  assert.ok(p.tracks.every((t) => isAudible(p, t)));
  p.tracks[1].solo = true;
  assert.deepEqual(p.tracks.map((t) => isAudible(p, t)), [false, true, false, false]);
  p.tracks[1].mute = true;
  assert.equal(isAudible(p, p.tracks[1]), false);
});

test('normalizeProject fills defaults and rejects junk', () => {
  assert.throws(() => normalizeProject({}));
  assert.throws(() => normalizeProject({ version: 99, tracks: [] }));
  const p = normalizeProject({ tracks: [{ type: 'synth', clips: [{ start: 0, length: 4, notes: [{ pitch: 60 }] }] }], bpm: 9999 });
  assert.equal(p.bpm, 300);
  assert.equal(p.tracks[0].fx.delay.time, 0.75);
  assert.equal(p.tracks[0].clips[0].notes[0].vel, 0.8);
  const demo = demoProject();
  assert.deepEqual(normalizeProject(JSON.parse(JSON.stringify(demo))), demo);
});

test('store undo / redo', () => {
  const { p } = song();
  const s = new Store(p);
  s.project.bpm = 90;
  s.commit();
  s.commit(); // no-op commit must not add history
  assert.equal(s.undoStack.length, 1);
  s.undo();
  assert.equal(s.project.bpm, 120);
  s.redo();
  assert.equal(s.project.bpm, 90);
  s.project.bpm = 100;
  s.commit();
  assert.equal(s.redoStack.length, 0);
});

test('wav header and samples', () => {
  const buf = encodeWav([new Float32Array([0, 1, -1]), new Float32Array([0.5, 2, -2])], 48000);
  const v = new DataView(buf);
  assert.equal(buf.byteLength, 44 + 12);
  assert.equal(String.fromCharCode(v.getUint8(0), v.getUint8(1), v.getUint8(2), v.getUint8(3)), 'RIFF');
  assert.equal(v.getUint16(22, true), 2);
  assert.equal(v.getUint32(24, true), 48000);
  assert.equal(v.getInt16(44, true), 0);
  assert.equal(v.getInt16(48, true), 32767);
  assert.equal(v.getInt16(50, true), 32767); // clipped
  assert.equal(v.getInt16(52, true), -32768);
});

test('misc helpers', () => {
  assert.equal(formatPosition(0), '1.1.1');
  assert.equal(formatPosition(5.5), '2.2.3');
  assert.ok(Math.abs(faderGain(0.8) - 1) < 1e-9);
});
