// Copies the in-browser OCR engine (Tesseract) and its English data into public/tesseract, so photos
// can be read on the device with no internet (the service worker keeps these files once used).
import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'public', 'tesseract');
mkdirSync(join(out, 'lang'), { recursive: true });
const files = [
  ['node_modules/tesseract.js/dist/worker.min.js', 'worker.min.js'],
  ['node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js', 'tesseract-core-lstm.wasm.js'],
  ['node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js', 'tesseract-core-simd-lstm.wasm.js'],
  ['node_modules/tesseract.js-core/tesseract-core-relaxedsimd-lstm.wasm.js', 'tesseract-core-relaxedsimd-lstm.wasm.js'],
  ['node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz', 'lang/eng.traineddata.gz'],
];
for (const [from, to] of files) copyFileSync(join(root, from), join(out, to));
console.log(`OCR assets copied to ${out}`);

// The ONNX runtime used by the meaning-search model, served by NEXUS itself (no CDN), so it works offline.
const ort = join(root, 'public', 'ort');
mkdirSync(ort, { recursive: true });
for (const f of ['ort-wasm-simd-threaded.asyncify.mjs', 'ort-wasm-simd-threaded.asyncify.wasm']) {
  copyFileSync(join(root, 'node_modules', 'onnxruntime-web', 'dist', f), join(ort, f));
}
console.log(`ONNX runtime copied to ${ort}`);
