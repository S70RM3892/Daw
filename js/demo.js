import { newProject, newTrack, newClip, newNote, SYNTH_PRESETS } from './model.js';

/** A short 8-bar song so a first-time visitor hears something right away. */
export function demoProject() {
  const p = newProject();
  p.name = 'Demo';
  p.bpm = 112;
  p.loop = { on: true, start: 0, end: 32 };

  const chords = [
    { root: 33, tones: [57, 60, 64] }, // Am
    { root: 29, tones: [53, 57, 60] }, // F
    { root: 36, tones: [55, 60, 64] }, // C
    { root: 31, tones: [55, 59, 62] }, // G
  ];

  const drums = newTrack('drums', 0, 'Drums');
  drums.fx.reverb = 0.08;
  for (let rep = 0; rep < 2; rep++) {
    const c = newClip(rep * 16, 16, 'Beat');
    for (let bar = 0; bar < 4; bar++) {
      const o = bar * 4;
      c.notes.push(newNote(36, o, 0.25, 0.95), newNote(36, o + 2, 0.25, 0.9));
      if (bar % 2 === 1) c.notes.push(newNote(36, o + 2.75, 0.25, 0.7));
      c.notes.push(newNote(38, o + 1, 0.25, 0.85), newNote(38, o + 3, 0.25, 0.85));
      for (let i = 0; i < 8; i++) c.notes.push(newNote(42, o + i * 0.5, 0.25, i % 2 ? 0.45 : 0.7));
      if (bar === 3) c.notes.push(newNote(46, o + 3.5, 0.5, 0.6));
    }
    if (rep === 1) c.notes.push(newNote(49, 0, 1, 0.6), newNote(39, 15, 0.25, 0.7), newNote(39, 15.5, 0.25, 0.8));
    drums.clips.push(c);
  }

  const bass = newTrack('synth', 1, 'Bass');
  bass.synth = { ...SYNTH_PRESETS.Bass };
  bass.volume = 0.78;
  for (let rep = 0; rep < 2; rep++) {
    const c = newClip(rep * 16, 16, 'Bass');
    chords.forEach((ch, bar) => {
      for (let i = 0; i < 8; i++) {
        const pitch = i === 6 ? ch.root + 12 : i === 3 ? ch.root + 7 : ch.root;
        c.notes.push(newNote(pitch, bar * 4 + i * 0.5, 0.4, i % 2 ? 0.7 : 0.9));
      }
    });
    bass.clips.push(c);
  }

  const pad = newTrack('synth', 2, 'Pad');
  pad.synth = { ...SYNTH_PRESETS.Pad };
  pad.volume = 0.62;
  pad.fx.reverb = 0.45;
  for (let rep = 0; rep < 2; rep++) {
    const c = newClip(rep * 16, 16, 'Chords');
    chords.forEach((ch, bar) => ch.tones.forEach((t) => c.notes.push(newNote(t, bar * 4, 4, 0.6))));
    pad.clips.push(c);
  }

  const lead = newTrack('synth', 3, 'Lead');
  lead.synth = { ...SYNTH_PRESETS.Pluck };
  lead.volume = 0.7;
  lead.fx.delay = { mix: 0.3, time: 0.75, feedback: 0.4 };
  lead.fx.reverb = 0.25;
  const melody = [
    [69, 0, 0.5], [72, 0.5, 0.5], [76, 1, 1], [74, 2, 0.5], [72, 2.5, 0.5], [69, 3, 1],
    [69, 4, 0.5], [72, 4.5, 0.5], [77, 5, 1], [76, 6, 0.5], [72, 6.5, 0.5], [69, 7, 1],
    [67, 8, 0.5], [72, 8.5, 0.5], [76, 9, 1], [74, 10, 0.5], [72, 10.5, 0.5], [67, 11, 1],
    [67, 12, 0.5], [71, 12.5, 0.5], [74, 13, 1], [71, 14, 0.5], [74, 14.5, 0.5], [79, 15, 1],
  ];
  const mc = newClip(16, 16, 'Melody');
  for (const [pitch, start, len] of melody) mc.notes.push(newNote(pitch, start, len, 0.85));
  lead.clips.push(mc);

  p.tracks.push(drums, bass, pad, lead);
  return p;
}
