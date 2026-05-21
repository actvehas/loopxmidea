#!/usr/bin/env node
// Ideogram v3 image generation
// Usage:
//   IDEOGRAM_API_KEY=xxx node scripts/ideogram.js "prompt" [--ar 16x9] [--speed TURBO|FLASH|DEFAULT|QUALITY] [--style AUTO|REALISTIC|DESIGN|GENERAL|FICTION] [--n 1] [--out out/dir] [--ref img.png ...]

import fs from 'node:fs';
import path from 'node:path';

const API_KEY = process.env.IDEOGRAM_API_KEY;
if (!API_KEY) { console.error('Missing IDEOGRAM_API_KEY'); process.exit(1); }

const args = process.argv.slice(2);
const prompt = args.find(a => !a.startsWith('--') && args[args.indexOf(a) - 1]?.startsWith('--') !== true) || args[0];
const flag = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : def;
};
const flagAll = (name) => args.reduce((acc, a, i) => (a === `--${name}` ? [...acc, args[i + 1]] : acc), []);

if (!prompt || prompt.startsWith('--')) {
  console.error('Usage: ideogram.js "<prompt>" [--ar 16x9] [--speed TURBO] [--style AUTO] [--n 1] [--out out] [--ref img.png ...]');
  process.exit(1);
}

const aspect = flag('ar', '16x9');
const speed = flag('speed', 'DEFAULT');
const style = flag('style', 'AUTO');
const n = parseInt(flag('n', '1'), 10);
const outDir = flag('out', 'out/ideogram');
const refs = flagAll('ref');

fs.mkdirSync(outDir, { recursive: true });

const form = new FormData();
form.append('prompt', prompt);
form.append('aspect_ratio', aspect);
form.append('rendering_speed', speed);
form.append('style_type', style);
form.append('num_images', String(n));
for (const r of refs) {
  const buf = fs.readFileSync(r);
  form.append('style_reference_images', new Blob([buf]), path.basename(r));
}

console.log(`[ideogram] ${speed} ${aspect} n=${n} refs=${refs.length}`);

const res = await fetch('https://api.ideogram.ai/v1/ideogram-v3/generate', {
  method: 'POST',
  headers: { 'Api-Key': API_KEY },
  body: form,
});

if (!res.ok) {
  console.error(`[ideogram] HTTP ${res.status}:`, await res.text());
  process.exit(1);
}

const json = await res.json();
const ts = Date.now();
for (let i = 0; i < json.data.length; i++) {
  const img = json.data[i];
  const file = path.join(outDir, `${ts}-${i}-${img.seed}.png`);
  const buf = Buffer.from(await (await fetch(img.url)).arrayBuffer());
  fs.writeFileSync(file, buf);
  console.log(`[ideogram] ${file}  (seed=${img.seed})`);
}
