// Saving files. In a browser this is a normal download. Inside the Android app (Capacitor)
// downloads from a WebView do nothing, so the file is written to Documents/BeatsForge instead,
// falling back to the system share sheet if that folder is not writable.
import { bytesToBase64, download } from './storage.js';

const cap = () => window.Capacitor;
export const isNative = () => !!cap()?.isNativePlatform?.();

function call(plugin, method, options) {
  const c = cap();
  if (c.Plugins?.[plugin]?.[method]) return c.Plugins[plugin][method](options);
  return c.nativePromise(plugin, method, options);
}

async function writeChunked(path, directory, bytes) {
  const CHUNK = 3 * 256 * 1024; // multiple of 3 so base64 chunks join cleanly
  await call('Filesystem', 'writeFile', { path, directory, recursive: true, data: bytesToBase64(bytes.subarray(0, CHUNK)) });
  for (let o = CHUNK; o < bytes.length; o += CHUNK) {
    await call('Filesystem', 'appendFile', { path, directory, data: bytesToBase64(bytes.subarray(o, o + CHUNK)) });
  }
}

/** Returns a short description of where the file went. */
export async function saveBlob(blob, filename) {
  if (!isNative()) {
    download(blob, filename);
    return filename;
  }
  const bytes = new Uint8Array(await blob.arrayBuffer());
  try {
    await writeChunked(`BeatsForge/${filename}`, 'DOCUMENTS', bytes);
    return `Documents/BeatsForge/${filename}`;
  } catch (err) {
    console.warn('Documents not writable, sharing instead', err);
    await writeChunked(filename, 'CACHE', bytes);
    const { uri } = await call('Filesystem', 'getUri', { path: filename, directory: 'CACHE' });
    await call('Share', 'share', { title: filename, url: uri });
    return filename;
  }
}
