// Copies the web app into www/, the folder Capacitor packages into the Android app.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'www');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out);
for (const item of ['index.html', 'css', 'js', 'assets', 'icon.svg', 'manifest.webmanifest']) {
  fs.cpSync(path.join(root, item), path.join(out, item), { recursive: true });
}
console.log('www/ ready');
