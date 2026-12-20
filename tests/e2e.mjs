// Browser smoke test. Needs Playwright with Chromium available: `node tests/e2e.mjs [screenshot.png]`
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };

const server = http.createServer((req, res) => {
  const file = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/\/$/, '/index.html'));
  if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' }).end(fs.readFileSync(file));
});
await new Promise((r) => server.listen(0, r));
const url = `http://localhost:${server.address().port}/`;

const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'ja-JP', permissions: ['microphone'] });
await ctx.addInitScript(() => localStorage.setItem('bf.tutorialDone', '1')); // the first-run guide is tested separately below
const page = await ctx.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));
page.on('dialog', (d) => d.accept());

const step = async (name, fn) => { await fn(); console.log('ok  ', name); };
const wait = (ms) => page.waitForTimeout(ms);
// Rendering is batched per animation frame, so wait for the DOM instead of asserting immediately.
const count = (sel, n) => page.waitForFunction(([s, k]) => document.querySelectorAll(s).length === k, [sel, n], { timeout: 3000 })
  .catch(async () => assert.fail(`expected ${n} x "${sel}", found ${await page.locator(sel).count()}`));

try {
  await page.goto(url);
  await page.waitForSelector('.track-row');

  await step('demo song loads with 4 tracks and clips', async () => {
    await count('.track-row', 4);
    await count('.clip', 7);
  });

  await step('playback advances and produces sound', async () => {
    await page.keyboard.press('Space');
    await wait(1200);
    const s = await page.evaluate(() => {
      const { engine } = window.__daw;
      let peak = 0;
      for (const tr of engine.project.tracks) peak = Math.max(peak, engine.level(tr.id));
      return { playing: engine.playing, beat: engine.currentBeat(), peak, master: engine.level(null), state: engine.ctx.state };
    });
    assert.equal(s.state, 'running');
    assert.ok(s.playing && s.beat > 1.5 && s.beat < 3.5, `beat ${s.beat}`);
    assert.ok(s.peak > 0.02 && s.master > 0.02, `levels ${s.peak} ${s.master}`);
    await page.keyboard.press('Space');
    assert.equal(await page.evaluate(() => window.__daw.engine.playing), false);
  });

  await step('loop wraps back to the loop start', async () => {
    const beat = await page.evaluate(async () => {
      const { engine, store } = window.__daw;
      store.project.loop = { on: true, start: 0, end: 2 };
      store.commit();
      engine.seek(0);
      engine.play();
      await new Promise((r) => setTimeout(r, 1500)); // 2 beats at 112 bpm = 1.07 s
      const b = engine.currentBeat();
      engine.stop();
      store.undo();
      return b;
    });
    assert.ok(beat > 0.3 && beat < 1.6, `beat ${beat}`);
  });

  await step('offline render is audible, finite and not clipping', async () => {
    const r = await page.evaluate(async () => {
      const { renderProject, audioBufferToWav } = await import('./js/audio/engine.js');
      const { engine, store } = window.__daw;
      const buf = await renderProject(store.project, engine.buffers);
      const d = buf.getChannelData(0);
      let peak = 0, sum = 0, bad = 0;
      for (let i = 0; i < d.length; i++) { const v = Math.abs(d[i]); if (!(v >= 0)) bad++; if (v > peak) peak = v; sum += v * v; }
      return { peak, rms: Math.sqrt(sum / d.length), bad, dur: buf.duration, wav: audioBufferToWav(buf).byteLength };
    });
    assert.equal(r.bad, 0);
    assert.ok(r.peak > 0.2 && r.peak <= 1.2, `peak ${r.peak}`);
    assert.ok(r.rms > 0.02, `rms ${r.rms}`);
    assert.ok(Math.abs(r.dur - (32 * 60 / 112 + 2.5)) < 0.01, `dur ${r.dur}`);
    assert.equal(r.wav, 44 + Math.ceil(r.dur * 48000) * 4);
    console.log('     render', r);
  });

  await step('with the Draw tool a click on a lane creates a clip; click in the piano roll adds a note; undo works', async () => {
    const lane = page.locator('.lane').nth(3);
    const box = await lane.boundingBox();
    await page.mouse.click(box.x + 24 * 4 * 1.5, box.y + 30); // bar 2 of the Lead track (empty)
    await count('.clip', 8);
    await page.waitForSelector('.pr-grid');
    const grid = await page.locator('.pr-grid').boundingBox();
    const scroll = await page.locator('.pr-scroll').boundingBox();
    await page.mouse.click(grid.x + 96 * 1.1, scroll.y + scroll.height / 2);
    await wait(100);
    const notes = await page.evaluate(() => { const { store } = window.__daw; return store.findClip(store.ui.selClip).clip.notes; });
    assert.equal(notes.length, 1);
    assert.equal(notes[0].start, 1);
    assert.ok(notes[0].pitch > 50 && notes[0].pitch < 72, `pitch ${notes[0].pitch}`);
    // drag the note one beat right and two rows up
    const n = await page.locator('.note').boundingBox();
    await page.mouse.move(n.x + 5, n.y + 5);
    await page.mouse.down();
    await page.mouse.move(n.x + 5 + 96, n.y + 5 - 32, { steps: 4 });
    await page.mouse.up();
    const moved = await page.evaluate(() => { const { store } = window.__daw; return store.findClip(store.ui.selClip).clip.notes[0]; });
    assert.equal(moved.start, 2);
    assert.equal(moved.pitch, notes[0].pitch + 2);
    await page.keyboard.press('Delete');
    await count('.note', 0);
    await page.keyboard.press('Control+z');
    await count('.note', 1);
  });

  await step('drag a clip along the timeline, duplicate, delete', async () => {
    const clip = page.locator('.clip.sel');
    const b = await clip.boundingBox();
    await page.mouse.move(b.x + 20, b.y + 30);
    await page.mouse.down();
    await page.mouse.move(b.x + 20 + 96, b.y + 30, { steps: 4 });
    await page.mouse.up();
    const start = await page.evaluate(() => { const { store } = window.__daw; return store.findClip(store.ui.selClip).clip.start; });
    assert.equal(start, 8);
    await page.keyboard.press('Control+d');
    await count('.clip', 9);
    await page.keyboard.press('Delete');
    await count('.clip', 8);
  });

  await step('synth parameters and mixer controls reach the audio graph', async () => {
    await page.locator('.track-head').nth(1).click({ position: { x: 8, y: 60 } });
    await page.locator('[data-tab=device]').click();
    await page.locator('#device select').first().selectOption('Pad');
    const r = await page.evaluate(async () => {
      const { store, engine } = window.__daw;
      const tr = store.project.tracks[1];
      tr.mute = true; store.commit();
      await new Promise((r) => setTimeout(r, 200));
      const g = engine.graph.tracks.get(tr.id).fader.gain.value;
      store.undo();
      return { attack: tr.synth.a, muteGain: g };
    });
    assert.equal(r.attack, 0.35);
    assert.ok(r.muteGain < 0.001, `gain ${r.muteGain}`);
  });

  await step('audio import, persistence across reload, and export with audio', async () => {
    await page.evaluate(async () => {
      const { encodeWav } = await import('./js/audio/wav.js');
      const sr = 48000, d = new Float32Array(sr * 2);
      for (let i = 0; i < d.length; i++) d[i] = 0.5 * Math.sin((2 * Math.PI * 440 * i) / sr);
      await window.__daw.importAudio(encodeWav([d], sr), 'tone.wav', 'audio/wav', 0);
    });
    await count('.clip.audio', 1);
    await wait(600); // autosave debounce
    await page.reload();
    await page.waitForSelector('.clip.audio');
    await page.waitForFunction(() => window.__daw.engine.buffers.size === 1);
    const r = await page.evaluate(() => {
      const { store, engine } = window.__daw;
      const tr = store.project.tracks.at(-1);
      return { type: tr.type, len: tr.clips[0].length, dur: [...engine.buffers.values()][0].duration, tracks: store.project.tracks.length };
    });
    assert.equal(r.type, 'audio');
    assert.ok(Math.abs(r.dur - 2) < 0.01 && Math.abs(r.len - (2 * 112) / 60) < 0.01, JSON.stringify(r));
  });

  await step('project file round-trip (save -> new -> open)', async () => {
    const [dl] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Control+s')]);
    const file = await dl.path();
    const before = await page.evaluate(() => JSON.stringify(window.__daw.store.project));
    await page.locator('#btn-menu').click();
    await page.getByRole('button', { name: '新規' }).click();
    await count('.track-row', 2);
    await page.setInputFiles('#proj-file', { name: 'Demo.dawproj.json', mimeType: 'application/json', buffer: fs.readFileSync(file) });
    await page.waitForFunction(() => window.__daw.store.project.tracks.length === 5);
    assert.equal(await page.evaluate(() => JSON.stringify(window.__daw.store.project)), before);
  });

  await step('microphone recording creates an audio clip', async () => {
    await page.getByRole('button', { name: 'マイク録音' }).click();
    await page.waitForFunction(() => window.__daw.rec && window.__daw.engine.playing);
    await wait(1200);
    const n = await page.locator('.clip.audio').count();
    await page.getByRole('button', { name: 'マイク録音' }).click();
    await page.waitForFunction((n) => document.querySelectorAll('.clip.audio').length === n + 1, n);
    assert.equal(await page.evaluate(() => window.__daw.engine.playing), false);
  });

  await step('language switch', async () => {
    await page.locator('#btn-menu').click();
    await page.getByRole('button', { name: 'English' }).click();
    await page.getByRole('tab', { name: 'Mixer' }).waitFor();
    await page.locator('#btn-menu').click();
    await page.getByRole('button', { name: '日本語' }).click();
    await page.getByRole('tab', { name: 'ミキサー' }).waitFor();
  });

  await step('sampled GM instrument and drum kit: bank loads, plays live and renders offline', async () => {
    const r = await page.evaluate(async () => {
      const app = window.__daw;
      const { engine, store } = app;
      const { renderProject } = await import('./js/audio/engine.js');
      const { newProject, newTrack, newClip, newNote } = await import('./js/model.js');
      const gm = app.addTrack('gm');
      gm.gm.program = 0;
      await engine.sfLoading;
      engine.liveOn(gm.id, 60, 0.9);
      await new Promise((r) => setTimeout(r, 250));
      const live = engine.level(gm.id);
      engine.liveOff(gm.id, 60);
      // offline: a piano chord and a sampled kick + snare
      const p = newProject();
      const a = newTrack('gm', 0); a.gm.program = 48;
      const d = newTrack('drums', 1); d.kit = 0;
      const ca = newClip(0, 4); ca.notes.push(newNote(60, 0, 2), newNote(64, 0, 2), newNote(67, 0, 2));
      const cd = newClip(0, 4); cd.notes.push(newNote(36, 0, 0.25), newNote(38, 1, 0.25));
      a.clips.push(ca); d.clips.push(cd); p.tracks.push(a, d);
      const peakOf = async (proj) => { const b = await renderProject(proj, new Map(), engine.sf); let m = 0, bad = 0; for (const v of b.getChannelData(0)) { if (!(Math.abs(v) >= 0)) bad++; m = Math.max(m, Math.abs(v)); } return { m, bad }; };
      const both = await peakOf(p);
      a.mute = true; const drums = await peakOf(p);
      a.mute = false; d.mute = true; const strings = await peakOf(p);
      store.undo();
      return { names: engine.sf.programNames().slice(0, 2), live, both, drums, strings };
    });
    console.log('     gm', JSON.stringify(r));
    assert.ok(r.names[0] && r.live > 0.01, 'live GM note is silent');
    for (const k of ['both', 'drums', 'strings']) { assert.equal(r[k].bad, 0); assert.ok(r[k].m > 0.03 && r[k].m <= 1.2, `${k} peak ${r[k].m}`); }
  });

  await step('mixer strips and on-screen keys', async () => {
    await page.locator('[data-tab=mixer]').click();
    await count('.strip', (await page.evaluate(() => window.__daw.store.project.tracks.length)) + 1);
    await page.locator('.track-head').nth(1).click({ position: { x: 8, y: 60 } });
    await page.locator('[data-tab=keys]').click();
    await count('.pk.white', 15);
    const key = await page.locator('.pk.white').nth(3).boundingBox();
    await page.mouse.move(key.x + key.width / 2, key.y + key.height * 0.8);
    await page.mouse.down();
    await wait(150);
    const held = await page.evaluate(() => ({ n: window.__daw.engine.live.size, lv: window.__daw.engine.level(window.__daw.store.ui.selTrack) }));
    await page.mouse.up();
    assert.equal(held.n, 1);
    assert.ok(held.lv > 0.005, `level ${held.lv}`);
    assert.equal(await page.evaluate(() => window.__daw.engine.live.size), 0);
    await page.locator('.track-head').nth(0).click({ position: { x: 8, y: 60 } });
    await count('.pad', 10);
    await page.locator('[data-tab=editor]').click();
  });

  await page.evaluate(() => { window.__daw.loadDemo(); });
  await page.locator('.clip').nth(6).click({ position: { x: 30, y: 30 } });
  await wait(300);
  if (process.argv[2]) await page.screenshot({ path: process.argv[2] });

  await step('loop station: one button records -> plays -> overdubs; later loops lock to the bar', async () => {
    await page.locator('#btn-station').click();
    await page.waitForFunction(() => window.__daw.station.ready && window.__daw.station.status);
    await count('.st-main', 5);
    assert.equal(await page.locator('#top').isVisible(), false, 'the DAW is hidden in station mode');
    assert.equal(await page.evaluate(() => window.__daw.station.micError), null);
    const st = () => page.evaluate(() => { const s = window.__daw.station.status; return { bpm: s.bpm, measure: s.measure, clock0: s.clock0, t: s.tracks.map((x) => ({ state: x.state, len: x.len, alt: x.alt })) }; });
    const until = (i, state, timeout = 6000) => page.waitForFunction(([k, v]) => window.__daw.station.status.tracks[k].state === v, [i, state], { timeout });
    const main = (i) => page.locator('.st-main').nth(i);
    const sr = await page.evaluate(() => window.__daw.engine.ctx.sampleRate);
    // first loop: free length, pressing again loops it at once and sets the tempo
    await main(0).click();
    await until(0, 'rec');
    await wait(1200);
    await main(0).click();
    await until(0, 'play');
    let s = await st();
    assert.ok(s.t[0].len > sr * 1.0 && s.t[0].len < sr * 2.2, `first loop length ${s.t[0].len / sr}s`);
    assert.ok(s.clock0 != null && s.bpm >= 80 && s.bpm < 160, `tempo ${s.bpm}`);
    assert.ok(/再生中/.test(await main(0).innerText()));
    const d0 = await page.evaluate(async () => { const d = await window.__daw.station.dump(); let e = 0; for (const v of d.tracks[0].l) e += v * v; return Math.sqrt(e / d.tracks[0].len); });
    assert.ok(d0 > 0.001, `mic loop rms ${d0}`);
    const heard = await page.evaluate(async () => { let m = 0; for (let k = 0; k < 80; k++) { m = Math.max(m, window.__daw.engine.level(null)); await new Promise((r) => setTimeout(r, 20)); } return m; });
    assert.ok(heard > 0.001, `loop is not audible (${heard})`);
    // second loop: starts on a bar, ends on a bar
    await main(1).click();
    await until(1, 'rec');
    await wait(300);
    await main(1).click();
    await until(1, 'play');
    s = await st();
    const bars = s.t[1].len / s.measure;
    assert.ok(Math.abs(bars - Math.round(bars)) < 1e-6 && bars >= 1, `second loop is ${bars} bars`);
    // overdub, undo, redo
    await main(0).click();
    await until(0, 'dub');
    await wait(400);
    await main(0).click();
    await until(0, 'play');
    assert.equal((await st()).t[0].alt, 'undo');
    await page.locator('.st-undo').nth(0).click();
    await page.waitForFunction(() => window.__daw.station.status.tracks[0].alt === 'redo');
    await page.locator('.st-undo').nth(0).click();
    await page.waitForFunction(() => window.__daw.station.status.tracks[0].alt === 'undo');
    // stop, play, all stop / start
    await page.locator('.st-stop').nth(1).click();
    await until(1, 'stop');
    await main(1).click();
    await until(1, 'play');
    await page.locator('#st-all').click();
    await until(0, 'stop');
    await until(1, 'stop');
    await page.locator('#st-all').click();
    await until(0, 'play');
    await until(1, 'play');
  });

  await step('loop station: effects, rhythm, track settings, memory, send to DAW, hold-to-clear', async () => {
    const fxOn = () => page.evaluate(() => window.__daw.station.fxOn);
    await page.locator('[data-fx=in0]').click();
    await page.locator('[data-fx=tr1]').click();
    assert.deepEqual(await fxOn(), { in: [true, false, false, false], tr: [false, true, false, false] });
    await page.locator('.st-fxsw').nth(0).click();
    await page.waitForFunction(() => window.__daw.station.s.tracks[0].fx === true);
    await wait(300);
    // every effect can be built and switched on without an error or a silent / exploding output
    const types = await page.evaluate(() => window.__daw.station.trFx.types().map((x) => x.id));
    assert.ok(types.length >= 25, `${types.length} effects`);
    for (const id of types) {
      await page.evaluate((t) => { const s = window.__daw.station; s.setFx('tr', 0, { type: t }); s.setFx('tr', 0, { on: true }); s.setFx('in', 1, { type: ['repeat', 'scatter', 'shift', 'vinyl'].includes(t) ? 'lpf' : t }); s.setFx('in', 1, { on: true }); }, id);
      await wait(120);
      const lv = await page.evaluate(() => window.__daw.engine.level(null));
      assert.ok(Number.isFinite(lv) && lv < 1.5, `${id}: level ${lv}`);
    }
    await page.evaluate(() => { const s = window.__daw.station; s.setFx('tr', 0, { on: false }); s.setFx('in', 1, { on: false }); });
    // the picker dialog
    await page.locator('.st-fxpick').nth(2).click();
    await page.locator('.st-fxopt[data-type=pitch]').click();
    await page.locator('#st-dlg form button').click();
    assert.equal(await page.evaluate(() => window.__daw.station.s.fx.in[2].type), 'pitch');
    assert.ok(/PITCH/.test(await page.locator('[data-fx=in2]').innerText()));
    await page.locator('[data-fx=in0]').click();
    await page.locator('[data-fx=tr1]').click();
    // rhythm follows the loops' tempo
    await page.getByRole('button', { name: 'リズム' }).click();
    await wait(600);
    assert.ok(await page.evaluate(() => window.__daw.station.rstep > 0), 'rhythm is being scheduled');
    await page.getByRole('button', { name: 'リズム' }).click();
    // track settings reach the engine
    await page.getByRole('button', { name: 'トラック 2 トラック設定' }).click();
    await page.locator('#st-dlg input[type=checkbox]').nth(0).check();
    await page.locator('#st-dlg form button').click();
    assert.equal(await page.evaluate(() => window.__daw.station.s.tracks[1].reverse), true);
    await page.evaluate(() => window.__daw.station.setTrack(1, 'reverse', false));
    // memory round trip
    const before = await page.evaluate(() => window.__daw.station.status.tracks.map((t) => t.len));
    await page.evaluate(() => window.__daw.station.saveMemory(0));
    await page.evaluate(() => { const s = window.__daw.station; s.clear(0); s.clear(1); });
    await page.waitForFunction(() => window.__daw.station.status.clock0 == null);
    assert.equal(await page.evaluate(() => window.__daw.station.loadMemory(0)), true);
    await page.waitForFunction(() => window.__daw.station.status.tracks[0].state === 'stop');
    assert.deepEqual(await page.evaluate(() => window.__daw.station.status.tracks.map((t) => t.len)), before);
    // send to the DAW
    const clips = () => page.evaluate(() => window.__daw.store.project.tracks.reduce((n, t) => n + (t.type === 'audio' ? t.clips.length : 0), 0));
    const c0 = await clips();
    await page.getByRole('button', { name: 'DAWへ送る' }).click();
    await page.waitForFunction((n) => window.__daw.store.project.tracks.reduce((k, t) => k + (t.type === 'audio' ? t.clips.length : 0), 0) === n, c0 + 2, { timeout: 5000 });
    assert.equal(await page.evaluate(() => window.__daw.store.project.bpm), await page.evaluate(() => Math.round(window.__daw.station.status.bpm)));
    // hold STOP to clear
    const b = await page.locator('.st-stop').nth(0).boundingBox();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await wait(400);
    assert.notEqual(await page.evaluate(() => window.__daw.station.status.tracks[0].state), 'empty', 'a short press must not clear');
    await wait(1400);
    await page.mouse.up();
    await page.waitForFunction(() => window.__daw.station.status.tracks[0].state === 'empty');
    await page.evaluate(() => window.__daw.station.clear(1));
    await page.waitForFunction(() => window.__daw.station.status.clock0 == null);
    // keyboard, then back to the DAW
    await page.keyboard.press('1');
    await page.waitForFunction(() => window.__daw.station.status.tracks[0].state === 'rec');
    await wait(400);
    await page.keyboard.press('q');
    await page.waitForFunction(() => window.__daw.station.status.tracks[0].state === 'stop');
    await page.evaluate(() => window.__daw.station.clear(0));
    await page.getByRole('button', { name: 'DAWへ戻る' }).click();
    await page.waitForSelector('.track-row');
    assert.equal(await page.locator('#station').isVisible(), false);
  });

  // ---- tablet: 1280x800 touch screen, fresh profile ----
  const tctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, hasTouch: true, isMobile: true, locale: 'ja-JP', permissions: ['microphone'] });
  const tp = await tctx.newPage();
  tp.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  tp.on('pageerror', (e) => errors.push(String(e)));
  tp.on('dialog', (d) => d.accept());
  const cdp = await tctx.newCDPSession(tp);
  const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
  const swipe = async (x0, y0, x1, y1) => {
    await touch('touchStart', [[x0, y0]]);
    for (let i = 1; i <= 6; i++) { await touch('touchMove', [[x0 + ((x1 - x0) * i) / 6, y0 + ((y1 - y0) * i) / 6]]); await tp.waitForTimeout(20); }
    await touch('touchEnd', []);
    await tp.waitForTimeout(120);
  };
  const tcount = (sel, n) => tp.waitForFunction(([s, k]) => document.querySelectorAll(s).length === k, [sel, n], { timeout: 3000 })
    .catch(async () => assert.fail(`expected ${n} x "${sel}", found ${await tp.locator(sel).count()}`));
  const sel = () => tp.evaluate(() => { const { store } = window.__daw; const f = store.findClip(store.ui.selClip); return f && { start: f.clip.start, notes: f.clip.notes.map((n) => [n.start, n.pitch]) }; });
  // The UI is rebuilt on every change, so an element can be swapped out mid-measurement: retry.
  const box = async (loc) => { for (let i = 0; i < 40; i++) { const b = await loc.boundingBox().catch(() => null); if (b) return b; await tp.waitForTimeout(50); } assert.fail(`no box for ${loc}`); };
  await tp.goto(url);

  await step('tablet: first-run guide appears once and can be walked through', async () => {
    await tp.waitForSelector('.tut-card');
    for (let i = 0; i < 6; i++) await tp.getByRole('button', { name: '次へ' }).tap();
    await tp.getByRole('button', { name: '始める' }).tap();
    await tcount('.tut', 0);
    await tp.reload();
    await tp.waitForSelector('.track-row');
    await tp.waitForTimeout(600);
    await tcount('.tut', 0);
    assert.ok(await tp.evaluate(() => document.body.classList.contains('touch')));
  });

  await step('tablet: every control in the top bar is at least 44 px tall and nothing overflows', async () => {
    const r = await tp.evaluate(() => ({
      small: [...document.querySelectorAll('#top button, #tabs button')].filter((b) => b.getBoundingClientRect().height < 44).length,
      overflow: document.querySelector('#top').scrollWidth - document.querySelector('#top').clientWidth,
    }));
    assert.deepEqual(r, { small: 0, overflow: 0 });
  });

  await step('tablet: tap creates a clip and a note; a finger drags the note; swipe scrolls instead of editing', async () => {
    const lane = await box(tp.locator('.lane').nth(3));
    await tp.touchscreen.tap(lane.x + 24 * 4 * 1.5, lane.y + 40);
    await tcount('.clip', 8);
    await tp.waitForSelector('.pr-grid');
    const sc = await box(tp.locator('.pr-scroll'));
    const grid = await box(tp.locator('.pr-grid'));
    // a swipe over the empty grid must scroll it, not add notes
    const top0 = await tp.evaluate(() => document.querySelector('.pr-scroll').scrollTop);
    await swipe(sc.x + 400, sc.y + 200, sc.x + 400, sc.y + 80);
    const top1 = await tp.evaluate(() => document.querySelector('.pr-scroll').scrollTop);
    assert.ok(top1 > top0 + 40, `scroll ${top0} -> ${top1}`);
    assert.equal((await sel()).notes.length, 0);
    await tp.touchscreen.tap(grid.x + 96 * 1.1, sc.y + 150);
    await tcount('.note', 1);
    const before = (await sel()).notes[0];
    assert.equal(before[0], 1);
    const n = await box(tp.locator('.note'));
    await swipe(n.x + 6, n.y + n.height / 2, n.x + 6 + 96, n.y + n.height / 2 - 48);
    const after = (await sel()).notes[0];
    assert.deepEqual(after, [2, before[1] + 2]);
    // erase tool removes it with a tap
    await tp.getByRole('radio', { name: '消す' }).tap();
    const n2 = await box(tp.locator('.note'));
    await tp.touchscreen.tap(n2.x + 6, n2.y + n2.height / 2);
    await tcount('.note', 0);
    await tp.getByRole('radio', { name: '選択' }).tap();
  });

  await step('tablet: a finger drags the selected clip; pinch zooms the timeline', async () => {
    const c = await box(tp.locator('.clip.sel'));
    await swipe(c.x + 30, c.y + 40, c.x + 30 + 96, c.y + 40);
    assert.equal((await sel()).start, 8);
    const ppb0 = await tp.evaluate(() => window.__daw.store.ui.ppb);
    const a = await box(tp.locator('#arr'));
    const [cx, cy] = [a.x + 700, a.y + 150];
    await touch('touchStart', [[cx - 40, cy], [cx + 40, cy]]);
    for (let i = 1; i <= 6; i++) { await touch('touchMove', [[cx - 40 - i * 15, cy], [cx + 40 + i * 15, cy]]); await tp.waitForTimeout(20); }
    await touch('touchEnd', []);
    const ppb1 = await tp.evaluate(() => window.__daw.store.ui.ppb);
    assert.ok(ppb1 > ppb0 * 1.5, `ppb ${ppb0} -> ${ppb1}`);
  });

  await step('tablet: pads and piano keys play with several fingers at once', async () => {
    await tp.locator('.track-head').nth(2).tap({ position: { x: 8, y: 70 } });
    await tp.locator('[data-tab=keys]').tap();
    await tcount('.pk.white', 15);
    const k = await Promise.all([0, 2, 4].map((i) => box(tp.locator('.pk.white').nth(i))));
    await touch('touchStart', k.map((b) => [b.x + b.width / 2, b.y + b.height * 0.8]));
    await tp.waitForTimeout(150);
    assert.equal(await tp.evaluate(() => window.__daw.engine.live.size), 3);
    await touch('touchEnd', []);
    await tp.waitForTimeout(80);
    assert.equal(await tp.evaluate(() => window.__daw.engine.live.size), 0);
  });
  await step('tablet: loop station fills the screen with finger-sized controls and reacts on touch-down', async () => {
    await tp.locator('#btn-station').tap();
    await tp.waitForFunction(() => window.__daw.station.ready && window.__daw.station.status);
    const sizes = await tp.evaluate(() => {
      const r = (sel) => [...document.querySelectorAll(sel)].map((e) => e.getBoundingClientRect());
      const min = (sel, k) => Math.min(...r(sel).map((x) => x[k]));
      return {
        main: min('.st-main', 'width'), stop: min('.st-stop', 'height'), fx: min('.st-fxbtn', 'height'), head: min('#station .st-head .btn', 'height'), small: min('#station .st-thead .btn', 'height'),
        overflow: document.documentElement.scrollWidth > innerWidth || Math.max(...r('#station *').map((x) => x.right)) > innerWidth + 1 || Math.max(...r('#station .st-track').map((x) => x.bottom)) > innerHeight + 1,
        covers: document.getElementById('station').getBoundingClientRect().height === innerHeight,
      };
    });
    assert.ok(sizes.main >= 140 && sizes.stop >= 48 && sizes.fx >= 48 && sizes.head >= 44 && sizes.small >= 40 && !sizes.overflow && sizes.covers, JSON.stringify(sizes));
    const m = await box(tp.locator('.st-main').nth(2));
    await touch('touchStart', [[m.x + m.width / 2, m.y + m.height / 2]]);
    await tp.waitForFunction(() => ['rec', 'wait'].includes(window.__daw.station.status.tracks[2].state)); // before the finger lifts
    await touch('touchEnd', []);
    await tp.evaluate(() => window.__daw.station.clear(2));
    if (process.argv[2]) await tp.screenshot({ path: process.argv[2].replace(/\.png$/, '-station.png') });
    await tp.locator('#station .st-head .btn').first().tap();
    await tp.waitForSelector('.track-row');
  });
  if (process.argv[2]) await tp.screenshot({ path: process.argv[2].replace(/\.png$/, '-tablet.png') });
  await tctx.close();

  assert.deepEqual(errors, [], 'console errors');
  console.log('ALL PASSED');
} catch (err) {
  console.error('FAILED:', err.stack, '\nconsole errors:', errors);
  if (process.argv[2]) await page.screenshot({ path: process.argv[2] }).catch(() => {});
  process.exitCode = 1;
} finally {
  await browser.close();
  server.close();
}
