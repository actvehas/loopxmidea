#!/usr/bin/env node
/**
 * flow-account-manager.js — Resource manager pra contas Google Flow.
 *
 * Cada conta = 1 Chrome instance isolado (porta debug + profile + userdata dir).
 * Estado persistido em config/flow-accounts-state.json.
 *
 * CLI:
 *   node flow-account-manager.js acquire <jobId>        → JSON {account, ...} | exit 1 se nada livre
 *   node flow-account-manager.js wait-acquire <jobId>   → bloqueia até liberar uma conta
 *   node flow-account-manager.js release <accountId> [--reason X]
 *   node flow-account-manager.js status                 → JSON snapshot
 *   node flow-account-manager.js status --table         → tabela legível
 *
 * Status possíveis: free, busy, cooldown
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const REGISTRY = path.join(ROOT, 'config', 'flow-accounts.json');
const STATE = path.join(ROOT, 'config', 'flow-accounts-state.json');

function loadRegistry() {
  return JSON.parse(fs.readFileSync(REGISTRY, 'utf8'));
}

function loadState() {
  if (!fs.existsSync(STATE)) return {};
  try { return JSON.parse(fs.readFileSync(STATE, 'utf8')); }
  catch { return {}; }
}

function saveState(state) {
  fs.writeFileSync(STATE, JSON.stringify(state, null, 2));
}

function nowISO() { return new Date().toISOString(); }

function isCooldownExpired(entry) {
  if (!entry || entry.status !== 'cooldown') return false;
  if (!entry.blockedUntil) return true;
  return new Date(entry.blockedUntil).getTime() <= Date.now();
}

function resolveStatus(accId, state) {
  const entry = state[accId];
  if (!entry) return { status: 'free' };
  if (entry.status === 'cooldown' && isCooldownExpired(entry)) return { status: 'free', lastUsed: entry.blockedUntil };
  return entry;
}

function probeChromePort(port, timeoutMs = 800) {
  // Sync HTTP probe via curl (evita dependência node-fetch)
  const { spawnSync } = require('child_process');
  const r = spawnSync('curl', ['-sS', '-m', String(timeoutMs/1000), `http://localhost:${port}/json`]);
  if (r.status !== 0) return { alive: false };
  let tabs;
  try { tabs = JSON.parse(r.stdout.toString()); } catch { return { alive: true, flowProject: null }; }
  const flowTab = tabs.find(t => t.type === 'page' && /flow\/(project|tools\/flow\/project)/.test(t.url || ''));
  return { alive: true, flowProject: flowTab ? flowTab.url : null };
}

function statusSnapshot() {
  const reg = loadRegistry();
  const state = loadState();
  return reg.accounts
    .filter(a => a.enabled !== false)
    .map(a => {
      const tracked = resolveStatus(a.id, state);
      // Live probe: se Chrome ativo + tem Flow project tab e manager diz free, é "uso externo"
      const probe = probeChromePort(a.port);
      let liveOverride = null;
      if (tracked.status === 'free' && probe.alive && probe.flowProject) {
        liveOverride = { status: 'in_use_external', externalProject: probe.flowProject };
      }
      return { ...a, ...tracked, ...(liveOverride || {}), chromeAlive: probe.alive };
    });
}

function pickFree() {
  return statusSnapshot().find(a => a.status === 'free') || null;
}

function acquire(jobId, prefId) {
  const reg = loadRegistry();
  const state = loadState();
  const snap = statusSnapshot();
  // Conta é elegível só se status === 'free' (não in_use_external, busy, cooldown)
  // Se prefId for passado (dono de projeto reusado), SÓ aceita essa conta —
  // outra conta não consegue submeter no projeto alheio (fragmentaria).
  let free;
  if (prefId) {
    free = snap.find(a => a.id === prefId && a.status === 'free');
    if (!free) return null;  // dona não está livre → caller aguarda/cooldown
  } else {
    free = snap.find(a => a.status === 'free');
  }
  if (!free) return null;
  state[free.id] = {
    status: 'busy',
    jobId,
    since: nowISO(),
  };
  saveState(state);
  // Retorna apenas dados úteis pro caller
  const acc = reg.accounts.find(a => a.id === free.id);
  return { id: acc.id, email: acc.email, profile: acc.profile, port: acc.port, userdata: acc.userdata };
}

async function waitAcquire(jobId, opts = {}) {
  const reg = loadRegistry();
  const pollMs = (reg.config.acquirePollIntervalSeconds || 60) * 1000;
  const maxMs = (reg.config.acquireMaxWaitMinutes || 240) * 60 * 1000;
  const start = Date.now();
  let attempts = 0;
  while (Date.now() - start < maxMs) {
    const acc = acquire(jobId, opts.prefId);
    if (acc) return acc;
    attempts++;
    if (attempts === 1 || attempts % 5 === 0) {
      const snap = statusSnapshot();
      const busy = snap.filter(a => a.status === 'busy').map(a => `${a.id}(${a.jobId})`).join(',');
      const cd = snap.filter(a => a.status === 'cooldown').map(a => `${a.id}`).join(',');
      process.stderr.write(`⏳ Todas contas ocupadas/cooldown (busy=${busy} cooldown=${cd}). Aguardando ${pollMs/1000}s... [tentativa ${attempts}]\n`);
    }
    await new Promise(r => setTimeout(r, pollMs));
  }
  throw new Error(`acquire timeout após ${maxMs/60000}min`);
}

function release(accountId, opts = {}) {
  const reg = loadRegistry();
  const state = loadState();
  const reason = opts.reason || 'completed';
  const cdMap = {
    unusual_activity: reg.config.cooldownMinutesUnusualActivity,
    rate_limit: reg.config.cooldownMinutesUnusualActivity,
    generic_failure: reg.config.cooldownMinutesGenericFailure,
  };
  const cdMin = cdMap[reason];
  if (cdMin) {
    state[accountId] = {
      status: 'cooldown',
      reason,
      blockedUntil: new Date(Date.now() + cdMin * 60_000).toISOString(),
      lastJobId: state[accountId]?.jobId,
    };
  } else {
    state[accountId] = {
      status: 'free',
      lastUsed: nowISO(),
      lastJobId: state[accountId]?.jobId,
    };
  }
  saveState(state);
  return state[accountId];
}

// ─────────────────────────── CLI ───────────────────────────
function main() {
  const [cmd, ...args] = process.argv.slice(2);
  const flag = (name) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i+1] : null; };

  if (cmd === 'acquire') {
    const jobId = args[0] || 'unknown';
    const acc = acquire(jobId, flag('account'));
    if (!acc) { process.stderr.write('❌ Nenhuma conta livre\n'); process.exit(1); }
    console.log(JSON.stringify(acc));
    return;
  }
  if (cmd === 'wait-acquire') {
    const jobId = args[0] || 'unknown';
    waitAcquire(jobId, { prefId: flag('account') })
      .then(acc => console.log(JSON.stringify(acc)))
      .catch(e => { process.stderr.write(`❌ ${e.message}\n`); process.exit(1); });
    return;
  }
  if (cmd === 'release') {
    const accId = args[0];
    if (!accId) { process.stderr.write('uso: release <accountId> [--reason X]\n'); process.exit(1); }
    const res = release(accId, { reason: flag('reason') });
    console.log(JSON.stringify(res));
    return;
  }
  if (cmd === 'status') {
    const snap = statusSnapshot();
    if (args.includes('--table')) {
      console.log('ID  PORT  STATUS    JOB              EMAIL');
      console.log('──  ────  ────────  ───────────────  ─────');
      snap.forEach(a => {
        const job = a.jobId || (a.blockedUntil ? `until ${a.blockedUntil.slice(11,16)}` : '');
        console.log(`${a.id.padEnd(3)} ${String(a.port).padEnd(4)} ${a.status.padEnd(9)} ${(job||'').padEnd(16)} ${a.email}`);
      });
    } else {
      console.log(JSON.stringify(snap, null, 2));
    }
    return;
  }
  if (cmd === 'reset') {
    const accId = args[0];
    const state = loadState();
    if (accId === 'all') { saveState({}); console.log('✅ Reset all'); return; }
    delete state[accId];
    saveState(state);
    console.log(`✅ Reset ${accId}`);
    return;
  }

  console.error(`Uso:
  node flow-account-manager.js acquire <jobId>
  node flow-account-manager.js wait-acquire <jobId>
  node flow-account-manager.js release <accountId> [--reason unusual_activity|rate_limit|generic_failure]
  node flow-account-manager.js status [--table]
  node flow-account-manager.js reset <accountId|all>`);
  process.exit(1);
}

if (require.main === module) main();

module.exports = { acquire, waitAcquire, release, statusSnapshot };
