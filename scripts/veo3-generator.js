#!/usr/bin/env node
/**
 * veo3-generator.js — Gerador autônomo de vídeos VEO 3.1 via Puppeteer
 * Gerador autônomo — roda sozinho, zero interação manual.
 *
 * Uso:
 *   node scripts/veo3-generator.js <prompts-file> [--start N] [--end N] [--batch N] [--output dir]
 *
 * Exemplos:
 *   node scripts/veo3-generator.js prompts-veo3.md
 *   node scripts/veo3-generator.js prompts-veo3.md --start 1 --end 100 --output ./Cenas
 *   node scripts/veo3-generator.js prompts-veo3.md --batch 4
 *
 * Requer:
 *   npm install puppeteer-core (usa Chrome instalado, não baixa Chromium)
 */

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

// ============================================================
// CONFIG
// ============================================================
const FLOW_URL_DEFAULT = 'https://labs.google/fx/tools/flow';
const CHROME_PATH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const CHROME_PROFILE = 'Profile 4'; // your-flow-account@gmail.com — conta que comanda o Flow
const CHROME_USER_DATA = path.join(process.env.HOME, 'Library/Application Support/Google/Chrome');

const DEFAULTS = {
  batchSize: 4,         // prompts simultâneos
  pollInterval: 5000,  // check a cada 5s se imagem/vídeo ficou pronto — baixa em tempo real
  maxWaitTime: 300000,  // 5 min max por vídeo
  retryLimit: 2,        // retries por prompt falhado
  delayBetween: 3000,   // delay entre submissões
  outputDir: './Cenas',
};

// ============================================================
// PARSE ARGS
// ============================================================
function parseArgs() {
  const args = process.argv.slice(2);
  if (args.length === 0 || args[0] === '--help') {
    console.log(`
Uso: node veo3-generator.js <prompts-file> [opções]

Opções:
  --start N      Cena inicial (default: 1)
  --end N        Cena final (default: 9999)
  --batch N      Prompts simultâneos (default: 4)
  --output DIR   Pasta de saída (default: ./Cenas)
  --headless     Rodar sem janela visível
  --dry-run      Só mostra os prompts, não gera
`);
    process.exit(0);
  }

  const config = { ...DEFAULTS, promptsFile: args[0], start: 1, end: 9999, headless: false, dryRun: false, downloadOnly: false, flowUrl: FLOW_URL_DEFAULT, port: 9222 };

  for (let i = 1; i < args.length; i++) {
    switch (args[i]) {
      case '--start': config.start = parseInt(args[++i]); break;
      case '--end': config.end = parseInt(args[++i]); break;
      case '--batch': config.batchSize = parseInt(args[++i]); break;
      case '--output': config.outputDir = args[++i]; break;
      case '--headless': config.headless = true; break;
      case '--dry-run': config.dryRun = true; break;
      case '--download-only': config.downloadOnly = true; break;
      case '--url': config.flowUrl = args[++i]; break;
      case '--port': config.port = parseInt(args[++i]); break;
      case '--submit-only': config.submitOnly = true; break;
      case '--reuse-project': config.reuseProject = args[++i]; break;
    }
  }
  return config;
}

// ============================================================
// EXTRACT PROMPTS
// ============================================================
function extractPrompts(file, start, end) {
  const content = fs.readFileSync(file, 'utf-8');
  const prompts = [];
  for (const line of content.split('\n')) {
    const match = line.match(/^\(Cena (\d+)\)/);
    if (match) {
      const num = parseInt(match[1]);
      if (num >= start && num <= end) {
        prompts.push({ num, text: line.trim() });
      }
    }
  }
  return prompts;
}

// ============================================================
// MAIN
// ============================================================
async function main() {
  const config = parseArgs();

  // Extract prompts
  const prompts = extractPrompts(config.promptsFile, config.start, config.end);
  console.log(`📋 ${prompts.length} prompts (Cenas ${config.start}-${config.end})`);

  if (prompts.length === 0) {
    console.error('❌ Nenhum prompt encontrado no range');
    process.exit(1);
  }

  if (config.dryRun) {
    prompts.forEach(p => console.log(`  Cena ${p.num}: ${p.text.substring(0, 80)}...`));
    console.log(`\n✅ Dry run — ${prompts.length} prompts seriam processados`);
    process.exit(0);
  }

  // Create output dir
  fs.mkdirSync(config.outputDir, { recursive: true });

  // Check which scenes already exist
  const existing = new Set();
  if (fs.existsSync(config.outputDir)) {
    for (const file of fs.readdirSync(config.outputDir)) {
      const m = file.match(/Cena[_\s]*(\d+)/i);
      if (m) existing.add(parseInt(m[1]));
    }
  }
  let pending = prompts.filter(p => !existing.has(p.num));
  console.log(`⏭️  ${existing.size} cenas já existem (disco), ${pending.length} pendentes`);

  if (pending.length === 0) {
    console.log('✅ Todas as cenas já foram geradas!');
    process.exit(0);
  }

  // Load puppeteer
  let puppeteer;
  try {
    puppeteer = require('puppeteer-core');
  } catch {
    console.log('📦 Instalando puppeteer-core...');
    execSync('npm install puppeteer-core', { stdio: 'inherit' });
    puppeteer = require('puppeteer-core');
  }

  // Connect to Chrome on debug port (9222)
  // Launch Chrome first: killall "Google Chrome"; cp -r ~/Library/Application\ Support/Google/Chrome/Profile\ 4 /tmp/chrome-debug-profile/; /Applications/Google\ Chrome.app/Contents/MacOS/Google\ Chrome --user-data-dir=/tmp/chrome-debug-profile --remote-debugging-port=9222 --no-first-run "https://labs.google/fx/tools/flow" &
  console.log(`🔌 Conectando ao Chrome (localhost:${config.port})...`);
  let browser;
  try {
    browser = await puppeteer.connect({
      browserURL: `http://localhost:${config.port}`,
      defaultViewport: null,
      protocolTimeout: 300000,  // 5min — Chrome com muitos prompts demora pra responder Network.enable
    });
  } catch (err) {
    console.error('❌ Chrome não acessível na 9222. Lance com:');
    console.error('   killall "Google Chrome"; mkdir -p /tmp/chrome-debug-profile; cp -r ~/Library/Application\\ Support/Google/Chrome/Profile\\ 4 /tmp/chrome-debug-profile/ 2>/dev/null; nohup /Applications/Google\\ Chrome.app/Contents/MacOS/Google\\ Chrome --user-data-dir=/tmp/chrome-debug-profile --remote-debugging-port=9222 --no-first-run "https://labs.google/fx/tools/flow" &');
    process.exit(1);
  }

  const pages = await browser.pages();
  const flowPages = pages.filter(p => p.url().includes('labs.google/fx'));
  let page = flowPages[0];
  if (!page) {
    page = await browser.newPage();
  }
  await page.bringToFront();

  // MODO REUSE: abre um projeto existente (não cria novo). Usado pela retry de
  // submit — continua submetendo cenas faltantes NO MESMO projeto, sem fragmentar.
  if (config.reuseProject) {
    console.log('♻️  Reusando projeto existente:', config.reuseProject.slice(0, 70));
    try {
      await page.goto(config.reuseProject, { waitUntil: 'networkidle2', timeout: 30000 });
    } catch (e) {
      console.log('  (goto soft-failed: ' + e.message.slice(0, 80) + ')');
    }
    await sleep(6000);
    const hasEditorR = await page.$('div[data-slate-editor="true"]');
    if (!hasEditorR) { console.error('❌ Editor não apareceu no projeto reusado. Abortando.'); process.exit(1); }
    console.log('✅ Projeto reusado, editor pronto');
    // pula a criação de projeto novo abaixo
  } else {

  // Sempre criar projeto NOVO no Flow (requisito do canal: new_project_per_ep=true)
  console.log('🆕 Navegando para galeria do Flow para criar projeto NOVO...');
  try {
    await page.goto(config.flowUrl, { waitUntil: 'networkidle2', timeout: 30000 });
  } catch (e) {
    console.log('  (goto soft-failed: ' + e.message.slice(0, 80) + ')');
  }
  await sleep(8000); // gallery do Flow demora pra renderizar lista de projetos

  // Procura e clica em botão "New project" com normalização (lida com  , spans aninhados, etc)
  const clickResult = await page.evaluate(() => {
    const normalize = (s) => s.replace(/\s+/g, ' ').trim().toLowerCase();
    const patterns = [
      /new\s*project/i,
      /novo\s*projeto/i,
      /nuevo\s*proyecto/i,
      /crear\s*proyecto/i,
      /create\s*project/i,
    ];
    const isVisible = (el) => {
      const r = el.getBoundingClientRect();
      if (r.width < 10 || r.height < 10) return false;
      const cs = getComputedStyle(el);
      return cs.display !== 'none' && cs.visibility !== 'hidden' && cs.opacity !== '0';
    };
    const candidates = [...document.querySelectorAll('button, a, [role="button"], div[onclick], span')];
    const visibleBtns = [];
    for (const el of candidates) {
      const txt = normalize(el.textContent || '');
      if (!txt || txt.length > 60) continue;
      if (!isVisible(el)) continue;
      visibleBtns.push({ txt, el });
      for (const p of patterns) {
        if (p.test(txt)) {
          el.scrollIntoView({ block: 'center' });
          el.click();
          return { clicked: txt, total: visibleBtns.length };
        }
      }
    }
    // aria-label fallback
    for (const el of candidates) {
      if (!isVisible(el)) continue;
      const aria = (el.getAttribute('aria-label') || '').toLowerCase();
      if (aria && (aria.includes('new project') || aria.includes('create project') || aria.includes('nuevo proyecto') || aria.includes('novo projeto'))) {
        el.click();
        return { clicked: 'aria:' + aria, total: visibleBtns.length };
      }
    }
    // não achou — devolve sample dos primeiros 30 botões visíveis pra debug
    return { clicked: null, total: visibleBtns.length, sample: visibleBtns.slice(0, 30).map(b => b.txt) };
  });

  if (clickResult.clicked) {
    console.log(`✅ Clicou em "${clickResult.clicked}" — esperando editor carregar...`);
    await sleep(8000);
  } else {
    console.error(`⚠ Não encontrei botão "New project" (${clickResult.total} botões visíveis). Amostra:`);
    for (const t of (clickResult.sample || [])) console.error('    -', t);
  }

  // Confirma que o editor abriu
  const hasEditor = await page.$('div[data-slate-editor="true"]');
  if (!hasEditor) {
    console.error('❌ Editor do Flow não apareceu após criar projeto. Abortando.');
    process.exit(1);
  }
  console.log('✅ Projeto NOVO aberto, editor pronto');
  }  // fim do else (criação de projeto novo)

  // Imprime URL do projeto (pra retry reusar o mesmo)
  console.log('PROJECT_URL=' + page.url());

  // REUSE: escaneia cenas JÁ SUBMETIDAS no projeto (mesmo que ainda renderizando,
  // não baixadas) pra NÃO re-submeter do início. Scroll + coleta "(Cena NNN)" dos cards.
  if (config.reuseProject) {
    console.log('🔍 Escaneando cenas já submetidas no projeto (pra continuar de onde parou)...');
    const submitted = new Set();
    let lastH = 0;
    for (let i = 0; i < 60; i++) {
      const found = await page.evaluate(() => {
        const nums = new Set();
        // varre texto de todos os elementos procurando (Cena NNN)
        document.querySelectorAll('div, span, p').forEach(el => {
          const m = (el.textContent || '').match(/\(Cena[_ ]?(\d+)\)/i);
          if (m) nums.add(parseInt(m[1]));
        });
        // scroll o container pra carregar mais
        const cont = [...document.querySelectorAll('*')].find(el => {
          const cs = getComputedStyle(el);
          return (cs.overflowY === 'auto' || cs.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 50;
        });
        const h = cont ? cont.scrollHeight : 0;
        if (cont) cont.scrollTop = cont.scrollHeight;
        return { nums: [...nums], h };
      });
      found.nums.forEach(n => submitted.add(n));
      if (found.h === lastH) break;
      lastH = found.h;
      await sleep(900);
    }
    // Volta ao topo pro submit funcionar
    await page.evaluate(() => {
      const cont = [...document.querySelectorAll('*')].find(el => {
        const cs = getComputedStyle(el);
        return (cs.overflowY === 'auto' || cs.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 50;
      });
      if (cont) cont.scrollTop = 0;
    });
    await sleep(1500);
    submitted.forEach(n => existing.add(n));
    pending = prompts.filter(p => !existing.has(p.num));
    console.log(`   ✅ ${submitted.size} já submetidas no projeto — restam ${pending.length} pra submeter`);
    if (pending.length === 0) { console.log('✅ Todas já submetidas neste projeto!'); }
  }

  // Log current mode
  const modelCheck = await page.evaluate(() => {
    const btns = document.querySelectorAll('button');
    for (const b of btns) {
      const t = b.textContent.trim();
      if ((t.includes('Vídeo') || t.includes('Video')) && b.offsetParent) return 'video';
      if (t.includes('Banana') && b.offsetParent) return 'image';
    }
    return 'unknown';
  });
  console.log(`📷 Modo: ${modelCheck}`);

  console.log('✅ Conectado ao Google Labs Flow');

  // === DOWNLOAD-ONLY MODE ===
  if (config.downloadOnly) {
    console.log(`\n📥 Modo download-only — baixando ${pending.length} cenas do Flow...`);
    let totalDl = 0;
    let staleRounds = 0;
    const MAX_ROUNDS = 120; // 120 * 5s = 10 min max

    while (totalDl < pending.length && staleRounds < MAX_ROUNDS) {
      // Aggressive scroll to load virtual scroll items
      const scrollHeight = await page.evaluate(() => document.body.scrollHeight);
      const viewportH = await page.evaluate(() => window.innerHeight);
      for (let y = 0; y < scrollHeight; y += Math.floor(viewportH * 0.7)) {
        await page.evaluate((pos) => window.scrollTo(0, pos), y);
        await sleep(500);
      }
      await page.evaluate(() => window.scrollTo(0, 0));
      await sleep(1000);

      const dl = await downloadAllReady(page, pending, config);
      if (dl > 0) {
        totalDl += dl;
        staleRounds = 0;
        console.log(`  📥 +${dl} (total: ${totalDl}/${pending.length})`);
      } else {
        staleRounds++;
        if (staleRounds % 12 === 0) {
          console.log(`  ⏳ ${totalDl}/${pending.length} prontas (${staleRounds * 5}s sem novas)`);
        }
      }
      await sleep(5000);
    }
    console.log(`\n════════════════════════════════════════`);
    console.log(`✅ ${totalDl} baixadas de ${pending.length} esperadas`);
    console.log(`📁 Output: ${config.outputDir}`);
    browser.disconnect();
    return;
  }

  // === PHASE 1: Submit prompts com timing humanizado (anti-abuse Google) ===
  let submitted = 0;
  let downloaded = 0;
  let failed = [];
  const submittedNums = [];
  const submitTimestamps = [];  // forensics: pra ver rate quando bater bloqueio

  console.log(`\n🚀 ${pending.length} cenas — timing humanizado (25-55s entre submissões + jitter)`);

  // Detecção de bloqueio "unusual activity" do Google
  const checkBlocked = async () => {
    return await page.evaluate(() => {
      const bodyTxt = (document.body?.innerText || '').toLowerCase();
      return /unusual activity|atividade incomum|actividad inusual|sua conta foi/.test(bodyTxt);
    });
  };

  // Forensics: captura contexto quando Flow bloqueia
  const captureAntiAbuseEvidence = async (reason) => {
    const ev = {
      timestamp: new Date().toISOString(),
      account: process.env.FLOW_ACCOUNT_ID || 'unknown',
      reason,
      submittedCount: submitted,
      submittedNums: submittedNums.slice(),
      submitTimestamps: submitTimestamps.slice(),
      avgIntervalSec: submitTimestamps.length > 1
        ? Math.round((submitTimestamps[submitTimestamps.length-1] - submitTimestamps[0]) / (submitTimestamps.length-1) / 1000)
        : null,
      pageUrl: '',
      visibleText: '',
      cookies: 0,
    };
    try {
      ev.pageUrl = page.url();
      ev.visibleText = (await page.evaluate(() => (document.body?.innerText || '').slice(0, 1500)))
        .replace(/\s+/g, ' ').trim();
      ev.cookies = (await page.cookies()).length;
    } catch {}
    const fpath = `${require('os').homedir()}/loopxmidea/logs/flow-abuse-events.jsonl`;
    try {
      require('fs').mkdirSync(require('path').dirname(fpath), { recursive: true });
      require('fs').appendFileSync(fpath, JSON.stringify(ev) + '\n');
      console.error(`   🔬 Forensics gravado em ${fpath}`);
    } catch (e) { console.error(`   ⚠️  Forensics falhou: ${e.message}`); }
    return ev;
  };

  // Bloqueio transitório: espera 30s e segue pro próximo prompt (não recomeça).
  // Bloqueio PERSISTENTE: após MAX_CONSEC bloqueios seguidos a conta está
  // throttled de verdade — para de andar à toa e SAI sinalizando pro orquestrador
  // trocar de conta (mesmo projeto). Default 3 (env VEO3_MAX_CONSEC_BLOCKS).
  const MAX_CONSEC = parseInt(process.env.VEO3_MAX_CONSEC_BLOCKS || '3');
  let consecBlocks = 0;
  for (const prompt of pending) {
    if (await checkBlocked()) {
      consecBlocks++;
      if (consecBlocks >= MAX_CONSEC) {
        console.error(`\n🛑 CONTA BLOQUEADA: ${consecBlocks} bloqueios consecutivos — parando submit (conta throttled).`);
        await captureAntiAbuseEvidence('account_hard_blocked');
        break;
      }
      console.error(`\n🚨 Bloqueio (${consecBlocks}/${MAX_CONSEC}) antes da Cena ${prompt.num} — espera 30s e segue...`);
      await captureAntiAbuseEvidence('unusual_activity_detected');
      await sleep(30000);
      continue;
    }
    const success = await submitPrompt(page, prompt, config);
    if (success) {
      consecBlocks = 0;  // reset: conta voltou a aceitar
      submitted++;
      submittedNums.push(prompt.num);
      submitTimestamps.push(Date.now());
      console.log(`  ✅ Cena ${prompt.num} (${submitted}/${pending.length})`);
    } else {
      failed.push(prompt);
      console.log(`  ❌ Cena ${prompt.num} falhou`);
    }
    // Delay humanizado: variação ampla entre 6s e 60s (anti-padrão Google).
    // Distribuição em "buckets" pra simular pessoa real digitando em ritmos diferentes.
    // Override via env: VEO3_DELAY_MIN_S / VEO3_DELAY_MAX_S
    const MIN = parseInt(process.env.VEO3_DELAY_MIN_S || '6');
    const MAX = parseInt(process.env.VEO3_DELAY_MAX_S || '60');
    // Mix de "ritmos": rajada curta, ritmo normal, pausinha
    const r = Math.random();
    let delay;
    if (r < 0.35) delay = (MIN + Math.floor(Math.random() * 10)) * 1000;            // 6-16s — rajada
    else if (r < 0.75) delay = (15 + Math.floor(Math.random() * 20)) * 1000;        // 15-35s — normal
    else delay = (35 + Math.floor(Math.random() * (MAX - 35))) * 1000;              // 35-MAX s — pausinha
    // Jitter extra (±20%) pra evitar que apareçam segundos repetidos exatos
    delay = Math.floor(delay * (0.8 + Math.random() * 0.4));
    console.log(`  ⏱ próximo em ${Math.round(delay/1000)}s`);
    // Quebra delay em sub-intervalos com movimentação de mouse aleatória entre eles
    const chunks = 3 + Math.floor(Math.random() * 4); // 3-6 chunks
    const chunkMs = delay / chunks;
    for (let i = 0; i < chunks; i++) {
      await sleep(chunkMs + Math.floor((Math.random() - 0.5) * chunkMs * 0.3));
      try {
        // Movimento de mouse com timing variável
        await page.mouse.move(
          200 + Math.floor(Math.random() * 900),
          150 + Math.floor(Math.random() * 500),
          { steps: 5 + Math.floor(Math.random() * 12) }
        );
        // Às vezes scroll aleatório (5% chance por chunk)
        if (Math.random() < 0.15) {
          await page.evaluate((dy) => window.scrollBy(0, dy), Math.floor((Math.random() - 0.5) * 400));
          await sleep(500 + Math.floor(Math.random() * 1500));
        }
      } catch {}
    }
  }

  console.log(`\n📋 ${submitted} submetidas, ${failed.length} falharam`);

  // Em modo submit-only (flow-watch roda em paralelo), sai aqui
  if (config.submitOnly) {
    console.log('🏁 --submit-only: saindo (flow-watch.js cuida do download em paralelo)');
    try { browser.disconnect(); } catch {}
    return;
  }

  // === PHASE 2: Download all generated images ===
  console.log(`\n📥 Baixando imagens geradas...`);
  let staleRounds = 0;
  const MAX_STALE = 60; // 60 rounds * 10s = 10 min max wait
  const resubmitCount = new Map(); // sceneNum -> n. de re-submissões (cap 3)

  while (downloaded < submitted && staleRounds < MAX_STALE) {
    await sleep(config.pollInterval);
    const dl = await downloadAllReady(page, pending, config);
    if (dl > 0) {
      downloaded += dl;
      staleRounds = 0;
      console.log(`  📥 +${dl} (total: ${downloaded}/${submitted})`);
    } else {
      staleRounds++;
      if (staleRounds % 6 === 0) {
        // Scroll to trigger lazy loading
        await page.evaluate(() => { window.scrollTo(0, document.body.scrollHeight); });
        await sleep(1000);
        await page.evaluate(() => { window.scrollTo(0, 0); });
        // Detecta cenas falhadas → RE-SUBMETE o prompt original (não só clica retry)
        const failedNums = await findFailedScenes(page);
        if (failedNums.length > 0) {
          // Limita resubmits por cena (max 3)
          const toResubmit = failedNums.filter(n => (resubmitCount.get(n) || 0) < 3);
          if (toResubmit.length > 0) {
            console.log(`  🔄 Re-submetendo ${toResubmit.length} cena(s) falhadas: ${toResubmit.join(',')}`);
            for (const num of toResubmit) {
              const prompt = pending.find(p => p.num === num);
              if (!prompt) continue;
              const ok = await submitPrompt(page, prompt, config);
              if (ok) {
                resubmitCount.set(num, (resubmitCount.get(num) || 0) + 1);
                await sleep(1500);
              }
            }
            staleRounds = Math.max(0, staleRounds - 3);
          }
        }
        console.log(`  ⏳ ${downloaded}/${submitted} prontas (${staleRounds * 10}s sem novas)`);
      }
    }
  }

  // === PHASE 3: Retry failed ===
  if (failed.length > 0) {
    console.log(`\n🔄 Retentando ${failed.length} falhados...`);
    for (const prompt of failed) {
      const success = await submitPrompt(page, prompt, config);
      if (success) {
        submitted++;
        await sleep(12000);
      }
    }
    for (let i = 0; i < 30; i++) {
      await sleep(config.pollInterval);
      const dl = await downloadAllReady(page, pending, config);
      if (dl > 0) { downloaded += dl; console.log(`  📥 +${dl} (retry)`); }
    }
  }

  console.log(`\n════════════════════════════════════════`);
  console.log(`✅ ${downloaded} baixadas de ${submitted} submetidas`);
  console.log(`📁 Output: ${config.outputDir}`);
  if (failed.length > 0) {
    console.log(`⚠️  ${failed.length} falharam: Cenas ${failed.map(p => p.num).join(', ')}`);
  }

  // Não fecha o browser — é o Chrome do usuário
  browser.disconnect();
}

// ============================================================
// SUBMIT PROMPT
// ============================================================
async function submitPrompt(page, prompt, config) {
  // CDP trusted events (mesma técnica da flow-extension Chrome).
  // Em vez de page.keyboard.type (sintético, detectável pelo Google), usa
  // Input.insertText + Input.dispatchKeyEvent via CDPSession — eventos
  // que vêm do próprio Chrome, indistinguíveis de digitação humana.
  let client;
  try {
    client = await page.target().createCDPSession();
    // 1) Focus editor via mouse click TRUSTED (não page.click sintético)
    const rect = await page.evaluate(() => {
      const el = document.querySelector('div[data-slate-editor="true"]');
      if (!el) return null;
      el.scrollIntoView({ block: 'center' });
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
    if (!rect) { console.error('    ❌ Editor Slate não encontrado'); return false; }

    await client.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x, y: rect.y, button: 'left', clickCount: 1, buttons: 1 });
    await client.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
    await sleep(180);

    // 2) Cmd+A + Backspace via CDP (modifier 4 = Meta no Mac)
    const isMac = process.platform === 'darwin';
    const mod = isMac ? 4 : 2;
    await client.send('Input.dispatchKeyEvent', { type: 'keyDown', modifiers: mod, key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65 });
    await client.send('Input.dispatchKeyEvent', { type: 'keyUp',   modifiers: mod, key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65 });
    await sleep(80);
    await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
    await client.send('Input.dispatchKeyEvent', { type: 'keyUp',   key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
    await sleep(160);

    // 3) Insert text TRUSTED (Slate aceita — mesma API que extensão usava)
    await client.send('Input.insertText', { text: prompt.text });
    await sleep(400);

    // Confirma que texto entrou
    const editorText = await page.evaluate(() => {
      const ed = document.querySelector('div[data-slate-editor="true"]');
      return ed ? ed.textContent.length : 0;
    });
    if (editorText < 10) { console.error('    ❌ Texto não apareceu no editor'); return false; }

    // 4) Submit — tenta clicar botão "arrow_forward Criar"; se falhar, Enter trusted
    const clicked = await page.evaluate(() => {
      const buttons = document.querySelectorAll('button');
      for (const btn of buttons) {
        if (btn.textContent.includes('arrow_forward') && btn.textContent.includes('Criar') && !btn.disabled && btn.offsetParent) {
          btn.click(); return true;
        }
      }
      return false;
    });
    if (!clicked) {
      await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
      await client.send('Input.dispatchKeyEvent', { type: 'keyUp',   key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    }
    await sleep(250);
    return true;
  } catch (err) {
    console.error(`    ❌ Erro ao submeter: ${err.message}`);
    return false;
  } finally {
    if (client) try { await client.detach(); } catch (_) {}
  }
}

// ============================================================
// WAIT FOR GENERATION
// ============================================================
async function waitForGeneration(page, expectedCount, config) {
  const startTime = Date.now();
  let lastVideoCount = 0;

  while (Date.now() - startTime < config.maxWaitTime * expectedCount) {
    await sleep(config.pollInterval);

    const videoCount = await page.evaluate(() => {
      return document.querySelectorAll('video[src*="storage.googleapis.com"], video[src*="getMediaUrlRedirect"]').length;
    });

    if (videoCount > lastVideoCount) {
      console.log(`    🎬 ${videoCount} vídeos detectados...`);
      lastVideoCount = videoCount;
    }

    // Check for errors
    const hasError = await page.evaluate(() => {
      const errorTexts = ['não pode ser criado', 'cannot be created', 'policy', 'violates', 'error'];
      const elements = document.querySelectorAll('div, span, p');
      for (const el of elements) {
        const text = (el.textContent || '').toLowerCase();
        if (errorTexts.some(e => text.includes(e)) && text.length < 200) {
          return text;
        }
      }
      return null;
    });

    if (hasError) {
      console.log(`    ⚠️ Possível erro: ${hasError.substring(0, 80)}`);
    }

    // Check if all are done (no spinners/loading)
    const isLoading = await page.evaluate(() => {
      return !!document.querySelector('[role="progressbar"], .loading, [aria-busy="true"]');
    });

    if (!isLoading && videoCount >= expectedCount) {
      console.log(`    ✅ Batch completo — ${videoCount} vídeos prontos`);
      return;
    }
  }

  console.log(`    ⏰ Timeout atingido após ${Math.round((Date.now() - startTime) / 1000)}s`);
}

// ============================================================
// DOWNLOAD ALL READY — scans page for new media and downloads
// ============================================================
// Detecta scenes que falharam (têm botão retry/error visível E nenhuma imagem/video final)
// Retorna array de números de cenas que precisam re-submissão
async function findFailedScenes(page) {
  return await page.evaluate(() => {
    const failed = new Set();
    const isVisible = (el) => {
      const r = el.getBoundingClientRect();
      if (r.width < 8 || r.height < 8) return false;
      const cs = getComputedStyle(el);
      return cs.display !== 'none' && cs.visibility !== 'hidden' && cs.opacity !== '0';
    };
    // Acha todos divs com texto (Cena_NNN)
    const allDivs = document.querySelectorAll('div, span, p');
    outer: for (const div of allDivs) {
      if (div.children.length > 4) continue;
      const text = (div.textContent || '').trim();
      const match = text.match(/\(Cena[_ ]?(\d+)\)/i);
      if (!match) continue;
      const sceneNum = parseInt(match[1]);
      // Walk up pra achar o card container
      let card = div.parentElement;
      for (let i = 0; i < 10 && card; i++, card = card.parentElement) {
        // Tem imagem/video final? → não é failed, pula pro próximo div
        const hasMedia = card.querySelector('video[src*="getMediaUrlRedirect"], img[src*="getMediaUrlRedirect"]');
        if (hasMedia) {
          const w = hasMedia.naturalWidth || 999;
          if (w > 200 || hasMedia.tagName === 'VIDEO') continue outer;
        }
        // Tem botão de retry visível?
        const retryBtn = [...card.querySelectorAll('button, [role="button"]')].find(b => {
          if (!isVisible(b)) return false;
          const aria = (b.getAttribute('aria-label') || '').toLowerCase();
          const title = (b.getAttribute('title') || '').toLowerCase();
          const txt = (b.textContent || '').trim().toLowerCase();
          const hint = aria + ' ' + title + ' ' + txt;
          return /retry|try again|reintent|tentar novamente|regenerate|regenerar|failed|error|fail/.test(hint);
        });
        if (retryBtn) {
          failed.add(sceneNum);
          break;
        }
        // Tem texto de erro/falha?
        const cardText = (card.textContent || '').toLowerCase();
        if (/failed|error|falhou|falha|content blocked|safety/.test(cardText)) {
          failed.add(sceneNum);
          break;
        }
      }
    }
    return [...failed];
  });
}

async function downloadAllReady(page, prompts, config) {
  let downloaded = 0;

  // Scroll the INNER scrollable div (Flow doesn't scroll document.body — uses overflow-y:auto on inner container)
  // Keep scrolling to bottom until scrollHeight stops growing (lazy-load triggered)
  let lastHeight = 0;
  for (let attempt = 0; attempt < 40; attempt++) {
    const curHeight = await page.evaluate(() => {
      const els = [...document.querySelectorAll('*')].filter(el => {
        const cs = getComputedStyle(el);
        return (cs.overflowY === 'auto' || cs.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 50;
      });
      if (!els.length) return 0;
      els[0].scrollTop = els[0].scrollHeight;
      return els[0].scrollHeight;
    });
    if (curHeight === lastHeight) break;
    lastHeight = curHeight;
    await sleep(1200);
  }
  // Walk back through container in steps so all cards materialize in DOM before extraction
  if (lastHeight > 0) {
    const STEP = 800;
    for (let pos = 0; pos <= lastHeight + STEP; pos += STEP) {
      await page.evaluate((p) => {
        const els = [...document.querySelectorAll('*')].filter(el => {
          const cs = getComputedStyle(el);
          return (cs.overflowY === 'auto' || cs.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 50;
        });
        if (els[0]) els[0].scrollTop = p;
      }, pos);
      await sleep(500);
    }
  }
  // Scroll back to top of inner container
  await page.evaluate(() => {
    const els = [...document.querySelectorAll('*')].filter(el => {
      const cs = getComputedStyle(el);
      return (cs.overflowY === 'auto' || cs.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 50;
    });
    if (els[0]) els[0].scrollTop = 0;
  });
  await sleep(500);

  // Extract all cards: each card has a prompt text div (with Cena number)
  // and a sibling/nearby image. They share the same parent container.
  const cards = await page.evaluate(() => {
    const seen = new Set();
    const results = [];

    // Find all divs with prompt text containing (Cena XXX)
    const allDivs = document.querySelectorAll('div');
    for (const div of allDivs) {
      if (div.children.length > 3) continue; // skip containers
      const text = div.textContent || '';
      const match = text.match(/\(Cena[_ ]?(\d+)\)/i);
      if (!match) continue;
      const sceneNum = parseInt(match[1]);
      if (seen.has(sceneNum)) continue;

      // Walk up to find the card container with VIDEO or IMAGE final media.
      // - Video channels: <video src="..."> (final mp4)
      // - Image channels: <img src="*getMediaUrlRedirect*"> with naturalWidth > 200 (avoid placeholder thumbs)
      let container = div.parentElement;
      for (let i = 0; i < 8; i++) {
        if (!container) break;
        const vid = container.querySelector('video[src*="getMediaUrlRedirect"], video[src*="storage.googleapis.com"]');
        if (vid && vid.src) {
          results.push({ sceneNum, url: vid.src, type: 'video' });
          seen.add(sceneNum);
          break;
        }
        const img = container.querySelector('img[src*="getMediaUrlRedirect"], img[src*="storage.googleapis.com"]');
        if (img && img.src && img.naturalWidth > 200) {
          results.push({ sceneNum, url: img.src, type: 'image' });
          seen.add(sceneNum);
          break;
        }
        container = container.parentElement;
      }
    }
    return results;
  });

  // Filter to only scenes we care about and haven't downloaded yet
  const existingFiles = new Set(fs.readdirSync(config.outputDir));

  for (const card of cards) {
    if (!prompts.some(p => p.num === card.sceneNum)) continue;

    const baseName = `(Cena_${String(card.sceneNum).padStart(3, '0')})`;
    const alreadyExists = [...existingFiles].some(f => f.includes(baseName));
    if (alreadyExists) continue;

    try {
      const result = await page.evaluate(async (url) => {
        const response = await fetch(url);
        const contentType = response.headers.get('content-type') || '';
        const blob = await response.blob();
        const ab = await blob.arrayBuffer();
        return { data: Array.from(new Uint8Array(ab)), contentType };
      }, card.url);

      const isVideo = result.contentType.includes('video') || result.contentType.includes('mp4');
      const ext = isVideo ? '.mp4' : '.jpg';
      const filename = `${baseName}${ext}`;
      const filepath = path.join(config.outputDir, filename);

      fs.writeFileSync(filepath, Buffer.from(result.data));
      existingFiles.add(filename);
      console.log(`    📥 Cena ${card.sceneNum} (${(result.data.length / 1024 / 1024).toFixed(1)}MB) [${isVideo ? 'video' : 'image'}]`);
      downloaded++;
    } catch (err) {
      console.error(`    ❌ Download Cena ${card.sceneNum} falhou: ${err.message}`);
    }
  }

  return downloaded;
}

// ============================================================
// DOWNLOAD VIDEOS (legacy)
// ============================================================
async function downloadVideos(page, prompts, config) {
  let downloaded = 0;

  // Collect both video and image URLs from the page
  const mediaUrls = await page.evaluate(() => {
    const results = [];
    // Videos
    const videos = document.querySelectorAll('video[src*="storage.googleapis.com"], video[src*="getMediaUrlRedirect"]');
    for (const v of videos) {
      if (v.src) results.push({ url: v.src, type: 'video' });
    }
    // Images (from getMediaUrlRedirect, skip icons and small images)
    const imgs = document.querySelectorAll('img[src*="getMediaUrlRedirect"]');
    for (const img of imgs) {
      if (img.naturalWidth > 200 && img.src) results.push({ url: img.src, type: 'image' });
    }
    return results;
  });

  for (const media of mediaUrls) {
    try {
      const promptIdx = downloaded;
      if (promptIdx >= prompts.length) break;

      const prompt = prompts[promptIdx];
      const ext = media.type === 'video' ? '.mp4' : '.jpg';
      const filename = `(Cena_${String(prompt.num).padStart(3, '0')})${ext}`;
      const filepath = path.join(config.outputDir, filename);

      // Skip if any version already exists (mp4 or jpg)
      const baseName = `(Cena_${String(prompt.num).padStart(3, '0')})`;
      const existing = fs.readdirSync(config.outputDir).find(f => f.startsWith(baseName));
      if (existing) {
        console.log(`    ⏭️  ${existing} já existe`);
        downloaded++;
        continue;
      }

      // Download via fetch in browser context
      const buffer = await page.evaluate(async (mediaUrl) => {
        const response = await fetch(mediaUrl);
        const blob = await response.blob();
        const arrayBuffer = await blob.arrayBuffer();
        return Array.from(new Uint8Array(arrayBuffer));
      }, media.url);

      fs.writeFileSync(filepath, Buffer.from(buffer));
      console.log(`    📥 ${filename} (${(buffer.length / 1024 / 1024).toFixed(1)}MB) [${media.type}]`);
      downloaded++;
    } catch (err) {
      console.error(`    ❌ Download falhou: ${err.message}`);
    }
  }

  return downloaded;
}

// ============================================================
// UTILS
// ============================================================
function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// ============================================================
// RUN
// ============================================================
main().catch(err => {
  console.error('💥 Erro fatal:', err);
  process.exit(1);
});
