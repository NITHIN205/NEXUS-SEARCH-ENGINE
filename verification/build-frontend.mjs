// Local-only build of the NEXUS frontend for browser verification while npm is offline.
// Uses the installed esbuild + Tailwind v4 compiler; framer-motion/lucide-react/recharts are shimmed.
import { build } from '/opt/npm-tools/node_modules/esbuild/lib/main.js';
import { compile } from '/opt/npm-tools/node_modules/tailwindcss/dist/lib.mjs';
import fs from 'node:fs';
import path from 'node:path';

const [, , srcRoot, outDir, apiBase] = process.argv;
const TW = '/opt/npm-tools/node_modules/tailwindcss';
fs.mkdirSync(outDir, { recursive: true });

// --- Tailwind: compile the app stylesheet against candidates scanned from the sources ---
function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]);
}
const candidates = new Set();
for (const file of [...walk(srcRoot), path.join(srcRoot, '..', 'index.html')]) {
  if (!/\.(tsx?|html)$/.test(file)) continue;
  for (const m of fs.readFileSync(file, 'utf8').matchAll(/[^\s"'`]+/g)) candidates.add(m[0]);
}
const cssPath = path.join(srcRoot, 'styles', 'index.css');
const compiler = await compile(fs.readFileSync(cssPath, 'utf8'), {
  base: path.dirname(cssPath),
  async loadStylesheet(id, base) {
    const file = id === 'tailwindcss' ? path.join(TW, 'index.css') : id.startsWith('tailwindcss/') ? path.join(TW, id.slice(12)) : path.resolve(base, id);
    return { path: file, base: path.dirname(file), content: fs.readFileSync(file, 'utf8') };
  },
});
const css = compiler.build([...candidates]);
fs.writeFileSync(path.join(outDir, 'app.css'), css);

// --- JS bundle ---
const shims = path.resolve(path.dirname(new URL(import.meta.url).pathname), 'shims');
await build({
  entryPoints: [path.join(srcRoot, 'main.tsx')],
  bundle: true,
  outfile: path.join(outDir, 'app.js'),
  format: 'esm',
  jsx: 'automatic',
  sourcemap: true,
  nodePaths: ['/opt/npm-tools/node_modules'],
  alias: {
    'framer-motion': path.join(shims, 'framer-motion.tsx'),
    'lucide-react': path.join(shims, 'lucide-react.tsx'),
    recharts: path.join(shims, 'recharts.tsx'),
  },
  define: {
    'import.meta.env.VITE_API_BASE_URL': JSON.stringify(apiBase),
    'import.meta.env.VITE_MAX_UPLOAD_MB': JSON.stringify('25'),
    'process.env.NODE_ENV': '"development"',
  },
  loader: { '.css': 'empty' },
  logLevel: 'warning',
});

let html = fs.readFileSync(path.join(srcRoot, '..', 'index.html'), 'utf8');
html = html.replace(/<link\s+href="https:\/\/fonts[^>]+>/s, '')
  .replace('<script type="module" src="/src/main.tsx"></script>', '<link rel="stylesheet" href="/app.css" /><script type="module" src="/app.js"></script>');
fs.writeFileSync(path.join(outDir, 'index.html'), html);
fs.copyFileSync(path.join(srcRoot, '..', 'public', 'nexus.svg'), path.join(outDir, 'nexus.svg'));
console.log(`built: ${(css.length / 1024).toFixed(1)} KB css, candidates ${candidates.size}`);
