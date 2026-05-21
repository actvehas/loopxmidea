#!/usr/bin/env node
// Dashboard sync — escaneia Projetos/Meus Canais/* e gera os dashboards
// em Projetos/LoopX/Dashboard/. Roda: node scripts/dashboard-sync.js
//
// Mapeamento de fases (por arquivos presentes no folder do EP):
//   roteiro.md                  -> fase 1 (Roteiro)
//   audio.wav                   -> fase 2 (TTS)
//   cenas-minutagem.md          -> fase 3 (Scene Director)
//   prompts-veo3.md / -bulk.txt -> fase 4 (Prompter)
//   Cenas/*.mp4                 -> fase 5 (Visual)
//   final.mp4                   -> fase 6 (Assembled)
//   youtube-metadata.json       -> publicado/pronto pra publicar

const fs = require('fs');
const path = require('path');

const VAULT = process.env.OBSIDIAN_VAULT || path.join(process.env.HOME, 'Documents/Obsidian Vault');
const CANAIS_DIR = path.join(VAULT, 'Projetos/Meus Canais');
const DASH_DIR = path.join(VAULT, 'Projetos/LoopX/Dashboard');
const DATA_DIR = path.join(DASH_DIR, 'data');

const PHASE_NAMES = {
  0: '0 · Fila',
  1: '1 · Roteiro',
  2: '2 · TTS',
  3: '3 · Cenas',
  4: '4 · Prompter',
  5: '5 · Visual',
  6: '6 · Montado',
  7: '7 · Publicado',
};

function detectPhase(epDir) {
  const has = (f) => fs.existsSync(path.join(epDir, f));
  const hasCenasMp4 = () => {
    const c = path.join(epDir, 'Cenas');
    if (!fs.existsSync(c)) return false;
    try { return fs.readdirSync(c).some((f) => f.endsWith('.mp4')); } catch { return false; }
  };
  if (has('youtube-metadata.json')) return 7;
  if (has('final.mp4') || has('video-final.mp4')) return 6;
  if (hasCenasMp4()) return 5;
  if (has('prompts-veo3.md') || has('prompts-bulk.txt')) return 4;
  if (has('cenas-minutagem.md')) return 3;
  if (has('audio.wav')) return 2;
  if (has('roteiro.md')) return 1;
  return 0;
}

function parseTitulosMd(file) {
  if (!fs.existsSync(file)) return [];
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  const out = [];
  let inNumberedBlock = false;
  let lastWasBlank = false;
  for (const line of lines) {
    // formato A: - [x] **NN** — Título · thumb: TEXTO
    const checkbox = line.match(/^-\s*\[([ x⏳])\]\s*\*\*(\d+)\*\*\s*[—\-–]\s*(.+?)(?:\s*·\s*thumb:\s*(.+?))?(?:\s*·.*)?$/);
    if (checkbox) {
      const status = checkbox[1] === 'x' ? 'done' : checkbox[1] === '⏳' ? 'wip' : 'queued';
      out.push({ status, ep: checkbox[2].padStart(2, '0'), titulo: checkbox[3].trim(), thumb: (checkbox[4] || '').trim() });
      inNumberedBlock = false;
      lastWasBlank = false;
      continue;
    }
    // formato B: N. Título   (só conta o PRIMEIRO bloco consecutivo no topo, separado depois por linha vazia)
    const numbered = line.match(/^(\d{1,3})\.\s+(.+)$/);
    if (numbered && !lastWasBlank) {
      const ep = numbered[1].padStart(2, '0');
      if (!out.find((t) => t.ep === ep)) out.push({ status: 'queued', ep, titulo: numbered[2].trim() });
      inNumberedBlock = true;
      lastWasBlank = false;
      continue;
    }
    if (line.trim() === '') { lastWasBlank = inNumberedBlock; continue; }
    if (line.startsWith('---') || /^={3,}/.test(line.trim())) lastWasBlank = true;
  }
  return out;
}

const PUBLICADO_DIRS = ['Publicado', 'Publicados', 'POSTADO', 'Postados'];

function scanChannel(channelName) {
  const dir = path.join(CANAIS_DIR, channelName);
  if (!fs.statSync(dir).isDirectory()) return null;
  const titulos = parseTitulosMd(path.join(dir, 'Titulos.md'));
  const titulosByEp = new Map(titulos.map((t) => [t.ep, t]));

  // Walk EP folders (formato: "NN - título" ou "NNN - título")
  const eps = [];
  const safeStat = (p) => { try { return fs.statSync(p); } catch { return null; } };
  const walk = (parentDir, isPublicado) => {
    for (const entry of fs.readdirSync(parentDir)) {
      if (PUBLICADO_DIRS.includes(entry)) {
        const pubDir = path.join(parentDir, entry);
        const ps = safeStat(pubDir);
        if (ps && ps.isDirectory()) walk(pubDir, true);
        continue;
      }
      const epMatch = entry.match(/^(\d{2,3})\s*-\s*(.+)$/);
      if (!epMatch) continue;
      const epDir = path.join(parentDir, entry);
      const stat = safeStat(epDir);
      if (!stat || !stat.isDirectory()) continue;
      const ep = epMatch[1].padStart(2, '0');
      const phase = isPublicado ? 7 : detectPhase(epDir);
      const fromTitulos = titulosByEp.get(ep);
      eps.push({
        ep,
        folder: entry,
        published: isPublicado,
        titulo: fromTitulos?.titulo || epMatch[2],
        phase,
        phaseName: PHASE_NAMES[phase],
        mtime: stat.mtimeMs,
        mtimeISO: new Date(stat.mtimeMs).toISOString().slice(0, 10),
      });
    }
  };
  walk(dir, false);
  // Add queued (no folder yet) — merge Titulos.md + fila.json manual entries
  const epsWithFolder = new Set(eps.map((e) => e.ep));
  const fromTitulos = titulos
    .filter((t) => t.status === 'queued' && !epsWithFolder.has(t.ep))
    .map((t) => ({ ep: t.ep, titulo: t.titulo, thumb: t.thumb || '', source: 'titulos', phase: 0, phaseName: PHASE_NAMES[0] }));
  const filaData = loadFila();
  const fromFila = ((filaData.channels && filaData.channels[channelName]) || [])
    .filter((f) => !epsWithFolder.has(f.ep))
    .map((f) => ({ ep: f.ep, titulo: f.titulo, thumb: f.thumb || '', source: 'fila', addedAt: f.addedAt, phase: 0, phaseName: PHASE_NAMES[0] }));
  const seenEp = new Set();
  const queued = [...fromFila, ...fromTitulos]
    .filter((e) => (seenEp.has(e.ep) ? false : seenEp.add(e.ep)))
    .sort((a, b) => a.ep.localeCompare(b.ep));

  return { channel: channelName, eps, queued };
}

function scanAll() {
  if (!fs.existsSync(CANAIS_DIR)) return [];
  return fs
    .readdirSync(CANAIS_DIR)
    .filter((n) => !n.startsWith('.'))
    .map(scanChannel)
    .filter(Boolean);
}

function mdTable(headers, rows) {
  const head = `| ${headers.join(' | ')} |`;
  const sep = `| ${headers.map(() => '---').join(' | ')} |`;
  const body = rows.map((r) => `| ${r.join(' | ')} |`).join('\n');
  return rows.length ? [head, sep, body].join('\n') : '_(vazio)_';
}

function buildProduction(channels) {
  const inProd = [];
  for (const c of channels) {
    for (const e of c.eps) {
      if (e.phase >= 1 && e.phase <= 6) inProd.push({ ...e, channel: c.channel });
    }
  }
  inProd.sort((a, b) => b.mtime - a.mtime);
  const rows = inProd.map((e) => [
    e.channel,
    `EP${e.ep}`,
    e.titulo.length > 60 ? e.titulo.slice(0, 57) + '...' : e.titulo,
    e.phaseName,
    e.mtimeISO,
  ]);
  return `# 🎬 Production

> EPs em produção (fase 1-6). Atualizado: ${new Date().toISOString().slice(0, 16).replace('T', ' ')}
> Refresh: \`node ~/loopxmidea/scripts/dashboard-sync.js\`

${mdTable(['Canal', 'EP', 'Título', 'Fase', 'Atualizado'], rows)}

## Resumo por canal

${mdTable(
  ['Canal', 'Em produção', 'Publicados', 'Na fila'],
  channels.map((c) => [
    c.channel,
    c.eps.filter((e) => e.phase >= 1 && e.phase <= 6).length,
    c.eps.filter((e) => e.phase === 7).length,
    c.queued.length,
  ]),
)}
`;
}

function buildCalendar(channels) {
  let out = `# 📅 Calendar

> Próximos EPs por canal (lidos de \`Titulos.md\`). Atualizado: ${new Date().toISOString().slice(0, 16).replace('T', ' ')}

`;
  for (const c of channels) {
    const next = c.queued.slice(0, 10);
    if (!next.length && !c.eps.some((e) => e.phase >= 1 && e.phase < 7)) continue;
    out += `## ${c.channel}\n\n`;
    const wip = c.eps
      .filter((e) => e.phase >= 1 && e.phase < 7)
      .sort((a, b) => a.ep.localeCompare(b.ep));
    if (wip.length) {
      out += `**Em produção:**\n\n`;
      out += mdTable(
        ['EP', 'Título', 'Fase'],
        wip.map((e) => [`EP${e.ep}`, e.titulo.slice(0, 70), e.phaseName]),
      );
      out += `\n\n`;
    }
    if (next.length) {
      out += `**Próximos da fila:**\n\n`;
      out += mdTable(['EP', 'Título'], next.map((t) => [`EP${t.ep}`, t.titulo.slice(0, 80)]));
      out += `\n\n`;
    }
  }
  return out;
}

function buildPerformance(channels) {
  const published = [];
  for (const c of channels) {
    for (const e of c.eps) {
      if (e.phase === 7) {
        const metaPath = path.join(CANAIS_DIR, c.channel, e.folder, 'youtube-metadata.json');
        let meta = {};
        try { meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')); } catch {}
        published.push({
          channel: c.channel,
          ep: e.ep,
          titulo: meta.title || e.titulo,
          published_at: meta.published_at || meta.publishedAt || '—',
          views: meta.views ?? meta.statistics?.viewCount ?? '—',
          likes: meta.likes ?? meta.statistics?.likeCount ?? '—',
          comments: meta.comments ?? meta.statistics?.commentCount ?? '—',
          revenue: meta.revenue ?? '—',
        });
      }
    }
  }
  return `# 📊 Performance

> EPs publicados. Stats vêm do \`youtube-metadata.json\` de cada EP — preencher manualmente ou via YouTube API.
> Atualizado: ${new Date().toISOString().slice(0, 16).replace('T', ' ')}

${mdTable(
  ['Canal', 'EP', 'Título', 'Publicado', 'Views', 'Likes', 'Comments', 'Revenue $'],
  published.map((p) => [
    p.channel,
    `EP${p.ep}`,
    (p.titulo || '').slice(0, 50),
    p.published_at,
    p.views,
    p.likes,
    p.comments,
    p.revenue,
  ]),
)}

## Total publicados por canal

${mdTable(
  ['Canal', 'Publicados'],
  channels
    .map((c) => [c.channel, c.eps.filter((e) => e.phase === 7).length])
    .filter((r) => r[1] > 0),
)}
`;
}

function buildIndex(channels) {
  const totalProd = channels.reduce(
    (s, c) => s + c.eps.filter((e) => e.phase >= 1 && e.phase <= 6).length,
    0,
  );
  const totalPub = channels.reduce((s, c) => s + c.eps.filter((e) => e.phase === 7).length, 0);
  const totalFila = channels.reduce((s, c) => s + c.queued.length, 0);
  return `# 🎛️ LoopX Dashboard

> Hub central. Atualizado: ${new Date().toISOString().slice(0, 16).replace('T', ' ')}
> Refresh: \`node ~/loopxmidea/scripts/dashboard-sync.js\`

| Métrica | Valor |
|---|---|
| Canais ativos | ${channels.length} |
| EPs em produção | ${totalProd} |
| EPs publicados | ${totalPub} |
| EPs na fila | ${totalFila} |

## Painéis

- [[01 - Production]] — quem tá rodando agora, em que fase
- [[02 - Calendar]] — próximos EPs por canal
- [[03 - Performance]] — publicados + views/likes/revenue

## Como atualizar

\`\`\`bash
node ~/loopxmidea/scripts/dashboard-sync.js
\`\`\`

Ou agendar via cron a cada 15min:
\`\`\`
*/15 * * * * /usr/local/bin/node $HOME/loopxmidea/scripts/dashboard-sync.js >> /tmp/loopx-dashboard.log 2>&1
\`\`\`
`;
}

function writeObsidianDocs(channels) {
  fs.mkdirSync(DASH_DIR, { recursive: true });
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(path.join(DATA_DIR, 'state.json'), JSON.stringify(channels, null, 2));
  fs.writeFileSync(path.join(DASH_DIR, '00 - Index.md'), buildIndex(channels));
  fs.writeFileSync(path.join(DASH_DIR, '01 - Production.md'), buildProduction(channels));
  fs.writeFileSync(path.join(DASH_DIR, '02 - Calendar.md'), buildCalendar(channels));
  fs.writeFileSync(path.join(DASH_DIR, '03 - Performance.md'), buildPerformance(channels));
}

function main() {
  const channels = scanAll();
  writeObsidianDocs(channels);
  console.log(`✅ Dashboard atualizado — ${channels.length} canais escaneados`);
  for (const c of channels) {
    const prod = c.eps.filter((e) => e.phase >= 1 && e.phase <= 6).length;
    const pub = c.eps.filter((e) => e.phase === 7).length;
    console.log(`   ${c.channel}: ${prod} em produção, ${pub} publicados, ${c.queued.length} na fila`);
  }
}

if (require.main === module) main();

const CALENDAR_CONFIG = path.join(__dirname, '../config/calendar.json');
const SCHEDULE_FILE = path.join(__dirname, '../config/schedule.json');
const FILA_FILE = path.join(__dirname, '../config/fila.json');

function loadFila() {
  try { return JSON.parse(fs.readFileSync(FILA_FILE, 'utf8')); }
  catch { return { channels: {} }; }
}

function saveFila(data) {
  fs.writeFileSync(FILA_FILE, JSON.stringify(data, null, 2));
}

function syncEntryToTitulosMd(channel, ep, titulo, thumb, action) {
  const filePath = path.join(CANAIS_DIR, channel, 'Titulos.md');
  let content = '';
  if (fs.existsSync(filePath)) content = fs.readFileSync(filePath, 'utf8');
  else content = `# Títulos — ${channel}\n\n> Formato: \`- [ ] **NN** — Título · thumb: TEXTO\`\n\n`;
  const lines = content.split('\n');
  const lineRe = new RegExp(`^-\\s*\\[[ x⏳]\\]\\s*\\*\\*${ep}\\*\\*\\s*[—\\-–]`);
  const idx = lines.findIndex((l) => lineRe.test(l));
  const thumbSuffix = thumb ? ` · thumb: ${thumb}` : '';
  const newLine = `- [ ] **${ep}** — ${titulo}${thumbSuffix}`;
  if (action === 'remove') {
    if (idx >= 0) lines.splice(idx, 1);
  } else if (action === 'update') {
    if (idx >= 0) lines[idx] = newLine;
    else lines.push(newLine);
  } else {
    if (idx < 0) {
      // find insertion point: after last `- [ ]/[x]/[⏳]` line near top, else at end before blank trailing
      let lastListIdx = -1;
      for (let i = 0; i < lines.length; i++) {
        if (/^-\s*\[[ x⏳]\]/.test(lines[i])) lastListIdx = i;
      }
      if (lastListIdx >= 0) lines.splice(lastListIdx + 1, 0, newLine);
      else lines.push(newLine);
    }
  }
  while (lines.length > 1 && lines[lines.length - 1] === '' && lines[lines.length - 2] === '') lines.pop();
  if (lines[lines.length - 1] !== '') lines.push('');
  fs.writeFileSync(filePath, lines.join('\n'));
}

function addFilaEntry(channel, titulo, thumb) {
  const data = loadFila();
  if (!data.channels) data.channels = {};
  if (!data.channels[channel]) data.channels[channel] = [];
  // auto-pick EP: max(existing eps across pastas + Titulos.md + fila) + 1
  const dir = path.join(CANAIS_DIR, channel);
  let maxEp = 0;
  const walkScan = (p) => {
    if (!fs.existsSync(p)) return;
    for (const entry of fs.readdirSync(p)) {
      if (PUBLICADO_DIRS.includes(entry)) { walkScan(path.join(p, entry)); continue; }
      const m = entry.match(/^(\d{2,3})\s*-\s*/);
      if (m) maxEp = Math.max(maxEp, parseInt(m[1], 10));
    }
  };
  walkScan(dir);
  for (const t of parseTitulosMd(path.join(dir, 'Titulos.md'))) maxEp = Math.max(maxEp, parseInt(t.ep, 10));
  for (const f of data.channels[channel]) maxEp = Math.max(maxEp, parseInt(f.ep, 10));
  const nextEp = String(maxEp + 1).padStart(2, '0');
  data.channels[channel].push({ ep: nextEp, titulo, thumb: thumb || '', addedAt: new Date().toISOString().slice(0, 10) });
  saveFila(data);
  try { syncEntryToTitulosMd(channel, nextEp, titulo, thumb, 'add'); } catch (e) { console.error('titulos sync (add):', e.message); }
  return nextEp;
}

function promoteFilaItem(channel, ep, titulo) {
  const channelDir = path.join(CANAIS_DIR, channel);
  if (!fs.existsSync(channelDir)) throw new Error('canal não encontrado');
  // Evita criar duplicado se já houver pasta com esse EP
  for (const entry of fs.readdirSync(channelDir)) {
    if (PUBLICADO_DIRS.includes(entry)) continue;
    const m = entry.match(/^(\d{2,3})\s*-\s*/);
    if (m && m[1].padStart(2, '0') === ep) {
      return { folder: entry, alreadyExisted: true };
    }
  }
  // Sanitiza título (remove chars problemáticos no FS)
  const safeTitulo = (titulo || '').replace(/[\/\\:*?"<>|]/g, '').trim().slice(0, 120) || 'Sem titulo';
  const folderName = `${ep} - ${safeTitulo}`;
  const dst = path.join(channelDir, folderName);
  fs.mkdirSync(dst, { recursive: true });
  return { folder: folderName, alreadyExisted: false };
}

function removeFilaEntry(channel, ep) {
  const data = loadFila();
  if (data.channels && data.channels[channel]) {
    data.channels[channel] = data.channels[channel].filter((e) => e.ep !== ep);
    saveFila(data);
  }
  try { syncEntryToTitulosMd(channel, ep, '', '', 'remove'); } catch (e) { console.error('titulos sync (remove):', e.message); }
}

function updateFilaEntry(channel, ep, patch) {
  const data = loadFila();
  let titulo = patch.titulo;
  let thumb = patch.thumb;
  if (data.channels && data.channels[channel]) {
    const entry = data.channels[channel].find((e) => e.ep === ep);
    if (entry) {
      if (patch.titulo !== undefined) entry.titulo = patch.titulo;
      if (patch.thumb !== undefined) entry.thumb = patch.thumb;
      titulo = entry.titulo;
      thumb = entry.thumb;
      saveFila(data);
    }
  }
  // If not in fila.json, read current from Titulos.md to preserve unchanged field
  if (titulo === undefined || thumb === undefined) {
    const t = parseTitulosMd(path.join(CANAIS_DIR, channel, 'Titulos.md')).find((x) => x.ep === ep);
    if (t) {
      if (titulo === undefined) titulo = t.titulo;
      if (thumb === undefined) thumb = t.thumb || '';
    }
  }
  try { syncEntryToTitulosMd(channel, ep, titulo || '', thumb || '', 'update'); } catch (e) { console.error('titulos sync (update):', e.message); }
}

function loadCalendarConfig() {
  try { return JSON.parse(fs.readFileSync(CALENDAR_CONFIG, 'utf8')); }
  catch { return { channels: {} }; }
}

function saveCalendarConfig(cfg) {
  fs.writeFileSync(CALENDAR_CONFIG, JSON.stringify(cfg, null, 2));
}

function loadScheduleOverrides() {
  try { const j = JSON.parse(fs.readFileSync(SCHEDULE_FILE, 'utf8')); return j.overrides || {}; }
  catch { return {}; }
}

function saveScheduleOverride(channel, ep, date) {
  let data;
  try { data = JSON.parse(fs.readFileSync(SCHEDULE_FILE, 'utf8')); }
  catch { data = { overrides: {} }; }
  if (!data.overrides) data.overrides = {};
  const key = `${channel}|${ep}`;
  if (date) data.overrides[key] = date;
  else delete data.overrides[key];
  fs.writeFileSync(SCHEDULE_FILE, JSON.stringify(data, null, 2));
}

function toISO(d) { return d.toISOString().slice(0, 10); }

// Gera schedule a partir das pendências (phase<7) + fila, por canal.
// Atribui datas seguindo days (dias da semana), começando em startDate ou hoje.
function buildSchedule(channels, cfg, overrides = {}, from = new Date()) {
  const events = [];
  const channelCfg = cfg.channels || {};
  for (const c of channels) {
    // Inclui TODOS os EPs do canal (em produção, prontos, publicados) + fila
    const pending = [
      ...c.eps.map((e) => ({ ep: e.ep, titulo: e.titulo, phase: e.phase, phaseName: e.phaseName })),
      ...c.queued.map((q) => ({ ep: q.ep, titulo: q.titulo, phase: 0, phaseName: PHASE_NAMES[0] })),
    ];
    const seen = new Set();
    const items = pending.filter((p) => (seen.has(p.ep) ? false : seen.add(p.ep)));
    items.sort((a, b) => a.ep.localeCompare(b.ep));

    const auto = [];
    const usedDates = new Set();
    for (const item of items) {
      const key = `${c.channel}|${item.ep}`;
      if (overrides[key]) {
        events.push({ date: overrides[key], channel: c.channel, ep: item.ep, titulo: item.titulo, phase: item.phase, phaseName: item.phaseName, manual: true, published: item.phase === 7 });
        usedDates.add(overrides[key]);
      } else if (item.phase < 7) {
        // só auto-distribui o que não foi publicado ainda
        auto.push(item);
      }
    }

    const cc = channelCfg[c.channel];
    if (!cc || !Array.isArray(cc.days) || !cc.days.length) continue;
    const startStr = cc.startDate;
    const start = startStr ? new Date(startStr + 'T00:00:00') : new Date(from.getFullYear(), from.getMonth(), from.getDate());
    const cursor = new Date(start);
    let safety = 0;
    for (const item of auto) {
      while ((!cc.days.includes(cursor.getDay()) || usedDates.has(toISO(cursor))) && safety++ < 3650) cursor.setDate(cursor.getDate() + 1);
      events.push({ date: toISO(cursor), channel: c.channel, ep: item.ep, titulo: item.titulo, phase: item.phase, phaseName: item.phaseName, manual: false });
      cursor.setDate(cursor.getDate() + 1);
    }
  }
  events.sort((a, b) => a.date.localeCompare(b.date) || a.channel.localeCompare(b.channel));
  return events;
}

module.exports = { scanAll, PHASE_NAMES, CANAIS_DIR, DASH_DIR, PUBLICADO_DIRS, loadCalendarConfig, saveCalendarConfig, buildSchedule, loadScheduleOverrides, saveScheduleOverride, addFilaEntry, removeFilaEntry, updateFilaEntry, writeObsidianDocs, promoteFilaItem };
