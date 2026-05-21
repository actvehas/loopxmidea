#!/usr/bin/env node
// ai33.pro image generation (Nano Banana, Seedream, Flux, GPT-Image, etc.)
// Usage:
//   AI33_API_KEY=xxx node scripts/ai33-image.js "<prompt>" [--model gemini-3.1-flash-image-preview] [--ar 16:9] [--res 2K] [--n 1] [--out dir] [--ref img.png ...]

import fs from 'node:fs';
import path from 'node:path';

const API_KEY = process.env.AI33_API_KEY;
if (!API_KEY) { console.error('Missing AI33_API_KEY'); process.exit(1); }

const args = process.argv.slice(2);
const flag = (name, def) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : def; };
const flagAll = (name) => args.reduce((acc, a, i) => (a === `--${name}` ? [...acc, args[i + 1]] : acc), []);
const prompt = args.find(a => !a.startsWith('--') && args[args.indexOf(a) - 1]?.startsWith('--') !== true);

if (!prompt) {
  console.error('Usage: ai33-image.js "<prompt>" [--model M] [--ar 16:9] [--res 2K] [--n 1] [--out dir] [--ref img.png]');
  process.exit(1);
}

const model = flag('model', 'gemini-3.1-flash-image-preview');
const ar = flag('ar', '16:9');
const res = flag('res', null);
const n = parseInt(flag('n', '1'), 10);
const outDir = flag('out', 'out/ai33');
const refs = flagAll('ref');
fs.mkdirSync(outDir, { recursive: true });

const modelParams = { aspect_ratio: ar };
if (res) modelParams.resolution = res;

// ai33 limita o prompt a 4000 — o limite é por BYTES (espanhol acentuado é multibyte).
// Trunca por bytes com folga (3700) pra nunca estourar.
let promptFinal = prompt;
const byteLen = (s) => Buffer.byteLength(s, 'utf8');
if (byteLen(promptFinal) > 3700) {
  let lo = 0, hi = promptFinal.length;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (byteLen(promptFinal.slice(0, mid)) <= 3700) lo = mid; else hi = mid - 1; }
  console.error(`[ai33] prompt ${byteLen(promptFinal)} bytes > 3700 — truncando pra ${lo} chars`);
  promptFinal = promptFinal.slice(0, lo);
}

const form = new FormData();
form.append('prompt', prompt);
form.append('model_id', model);
form.append('generations_count', String(n));
form.append('model_parameters', JSON.stringify(modelParams));
for (const r of refs) {
  form.append('assets', new Blob([fs.readFileSync(r)]), path.basename(r));
}

console.log(`[ai33] ${model} ${ar}${res ? ' ' + res : ''} n=${n} refs=${refs.length}`);

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// fetch + parse JSON com retry/backoff — tolera API fora do ar / corpo vazio
async function fetchJsonRetry(url, opts, label, tries = 5) {
  for (let attempt = 1; attempt <= tries; attempt++) {
    try {
      const r = await fetch(url, opts);
      const body = await r.text();
      if (!body || !body.trim()) throw new Error(`resposta vazia (HTTP ${r.status})`);
      const j = JSON.parse(body);
      return j;
    } catch (e) {
      if (attempt === tries) { console.error(`[ai33] ${label} falhou após ${tries} tentativas: ${e.message}`); process.exit(1); }
      const wait = Math.min(30000, 3000 * attempt);
      console.error(`[ai33] ${label} tentativa ${attempt}/${tries} falhou (${e.message}) — retry em ${wait/1000}s`);
      await sleep(wait);
    }
  }
}

// NOTA: o body (FormData) é consumido a cada fetch; recriamos a cada tentativa via factory
const buildForm = () => {
  const f = new FormData();
  f.append('prompt', promptFinal);
  f.append('model_id', model);
  f.append('generations_count', String(n));
  f.append('model_parameters', JSON.stringify(modelParams));
  for (const r of refs) f.append('assets', new Blob([fs.readFileSync(r)]), path.basename(r));
  return f;
};
// Submit + poll com retry no erro transitório do modelo (temporary_model_error)
let task;
const MODEL_TRIES = 3;
for (let modelAttempt = 1; modelAttempt <= MODEL_TRIES; modelAttempt++) {
  let submitJson;
  for (let attempt = 1; attempt <= 5; attempt++) {
    try {
      const r = await fetch('https://api.ai33.pro/v1i/task/generate-image', {
        method: 'POST', headers: { 'xi-api-key': API_KEY }, body: buildForm(),
      });
      const body = await r.text();
      if (!body || !body.trim()) throw new Error(`resposta vazia (HTTP ${r.status})`);
      submitJson = JSON.parse(body);
      break;
    } catch (e) {
      if (attempt === 5) { console.error(`[ai33] submit falhou após 5 tentativas: ${e.message}`); process.exit(1); }
      const wait = Math.min(30000, 3000 * attempt);
      console.error(`[ai33] submit tentativa ${attempt}/5 falhou (${e.message}) — retry em ${wait/1000}s`);
      await sleep(wait);
    }
  }
  if (!submitJson.success) { console.error('[ai33] submit error:', submitJson); process.exit(1); }
  const taskId = submitJson.task_id;
  console.log(`[ai33] task ${taskId} estimated=${submitJson.estimated_credits} remain=${submitJson.ec_remain_credits}`);
  task = null;
  for (let i = 0; i < 240; i++) {
    await sleep(4000);
    try {
      const r = await fetch(`https://api.ai33.pro/v1/task/${taskId}`, { headers: { 'xi-api-key': API_KEY } });
      const body = await r.text();
      if (!body || !body.trim()) { process.stdout.write(`\r[ai33] poll vazio — retry   `); continue; }
      task = JSON.parse(body);
    } catch (e) { process.stdout.write(`\r[ai33] poll erro (${e.message}) — retry   `); continue; }
    process.stdout.write(`\r[ai33] ${task.status} ${task.progress || 0}%   `);
    if (task.status === 'done' || task.status === 'error') break;
  }
  console.log('');
  if (task && task.status === 'done') break;
  const msg = (task && (task.error_message || '')) + '';
  if (modelAttempt < MODEL_TRIES && /temporary|model_error|overload|timeout/i.test(msg)) {
    console.error(`[ai33] erro transitório (${msg}) — tentativa ${modelAttempt}/${MODEL_TRIES}, refazendo em 15s`);
    await sleep(15000);
    continue;
  }
  break;
}

if (!task || task.status !== 'done') { console.error('[ai33] error:', (task && (task.error_message || task)) || 'sem task'); process.exit(1); }

const ts = Date.now();
const imgs = task.metadata?.result_images || [];
for (let i = 0; i < imgs.length; i++) {
  const file = path.join(outDir, `${ts}-${i}.png`);
  const buf = Buffer.from(await (await fetch(imgs[i].imageUrl)).arrayBuffer());
  fs.writeFileSync(file, buf);
  console.log(`[ai33] ${file}  (${imgs[i].width}x${imgs[i].height})`);
}
