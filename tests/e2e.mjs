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

  await step('double-click a lane creates a clip; click in the piano roll adds a note; undo works', async () => {
    const lane = page.locator('.lane').nth(3);
    const box = await lane.boundingBox();
    await page.mouse.dblclick(box.x + 24 * 4 * 1.5, box.y + 30); // bar 2 of the Lead track (empty)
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
    await page.getByRole('button', { name: 'Language' }).click();
    await page.getByRole('button', { name: 'Export WAV' }).waitFor();
    await page.getByRole('button', { name: 'Language' }).click();
  });

  await page.evaluate(() => { window.__daw.loadDemo(); });
  await page.locator('.clip').nth(6).click({ position: { x: 30, y: 30 } });
  await wait(300);
  if (process.argv[2]) await page.screenshot({ path: process.argv[2] });

  assert.deepEqual(errors, [], 'console errors');
  console.log('ALL PASSED');
} catch (err) {
  console.error('FAILED:', err.message, '\nconsole errors:', errors);
  if (process.argv[2]) await page.screenshot({ path: process.argv[2] }).catch(() => {});
  process.exitCode = 1;
} finally {
  await browser.close();
  server.close();
}
