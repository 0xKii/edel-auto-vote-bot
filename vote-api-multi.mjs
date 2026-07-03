#!/usr/bin/env node
/**
 * Edel Runway — Pure HTTP Multi-Account Bot
 * 
 * Session management:
 * - sessions/main.json (default, akun utama)
 * - sessions/akun2.json, sessions/akun3.json, ...
 * 
 * Usage:
 *   node vote-api-multi.mjs                    # Vote all accounts
 *   node vote-api-multi.mjs main               # Vote specific account
 *   ACCOUNT=akun2 node vote-api-multi.mjs      # Via env var
 */

import { readFileSync, writeFileSync, existsSync, readdirSync, mkdirSync } from 'fs';
import { basename } from 'path';

const BASE_URL = 'https://runway.edel.finance';
const TELEGRAM_BOT = 'YOUR_BOT_TOKEN_HERE';
const TELEGRAM_CHAT = process.env.TELEGRAM_CHAT_ID || '1551217576';
const SESSIONS_DIR = './sessions';
const STATE_DIR = './states';

const log = (m, accountId = '') => {
  const prefix = accountId ? `[${accountId}] ` : '';
  console.log(`[${new Date().toISOString()}] ${prefix}${m}`);
};

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// ── Session Management ───────────────────────────────────────────────────
function listAccounts() {
  if (!existsSync(SESSIONS_DIR)) return [];
  return readdirSync(SESSIONS_DIR)
    .filter(f => f.endsWith('.json'))
    .map(f => basename(f, '.json'));
}

function loadSession(accountId) {
  const file = `${SESSIONS_DIR}/${accountId}.json`;
  if (!existsSync(file)) throw new Error(`Session not found: ${accountId}`);
  return readFileSync(file, 'utf8').trim();
}

function saveSession(accountId, cookie) {
  const file = `${SESSIONS_DIR}/${accountId}.json`;
  writeFileSync(file, cookie);
  log(`Session saved: ${file}`, accountId);
}

// State per-account
function loadState(accountId) {
  const file = `${STATE_DIR}/${accountId}.json`;
  if (!existsSync(file)) return {};
  return JSON.parse(readFileSync(file, 'utf8'));
}

function saveState(accountId, state) {
  if (!existsSync(STATE_DIR)) {
    mkdirSync(STATE_DIR, { recursive: true });
  }
  const file = `${STATE_DIR}/${accountId}.json`;
  writeFileSync(file, JSON.stringify(state, null, 2));
}

// ── HTTP Client ──────────────────────────────────────────────────────────
async function apiCall(path, accountId, options = {}) {
  const cookie = loadSession(accountId);
  const url = `${BASE_URL}${path}`;
  
  const res = await fetch(url, {
    method: options.method || 'GET',
    headers: {
      'accept': 'application/json',
      'cookie': cookie,
      'content-type': 'application/json',
      'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      ...options.headers,
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  if (res.status === 401 || res.status === 403) {
    throw new Error('SESSION_EXPIRED');
  }

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`API ${res.status} ${path}: ${text.substring(0, 200)}`);
  }

  return res.json();
}

// ── Demand Index ─────────────────────────────────────────────────────────
let cachedDemandMap = null;
let cacheTimestamp = 0;

async function fetchDemandMap(accountId) {
  const now = Date.now();
  if (cachedDemandMap && (now - cacheTimestamp < 300000)) {
    return cachedDemandMap; // cache 5 min
  }

  try {
    const data = await apiCall('/demand-index', accountId);
    const map = new Map();
    if (data.rankings) {
      for (const r of data.rankings) {
        map.set(r.assetId, { 
          rank: r.rank, 
          ticker: r.ticker, 
          winRate: r.decisions > 0 ? (r.wins / r.decisions * 100) : 0 
        });
      }
    }
    log(`Demand index: ${data.rankings?.length || 0} assets`, accountId);
    cachedDemandMap = map;
    cacheTimestamp = now;
    return map;
  } catch (e) {
    log(`Demand index failed: ${e.message}`, accountId);
    return cachedDemandMap || new Map();
  }
}

function pickByDemand(assetAId, assetBId, demandMap) {
  const a = demandMap.get(assetAId);
  const b = demandMap.get(assetBId);

  if (a && b) {
    if (a.rank < b.rank) return { pick: assetAId, reason: `🟢 ${a.ticker} #${a.rank} (${a.winRate.toFixed(1)}% WR) > ${b.ticker} #${b.rank}` };
    if (b.rank < a.rank) return { pick: assetBId, reason: `🟢 ${b.ticker} #${b.rank} (${b.winRate.toFixed(1)}% WR) > ${a.ticker} #${a.rank}` };
    const pick = a.winRate >= b.winRate ? assetAId : assetBId;
    const pickData = pick === assetAId ? a : b;
    return { pick, reason: `🟡 ${pickData.ticker} #${pickData.rank} (tie)` };
  }

  if (a && !b) return { pick: assetAId, reason: `🟢 ${a.ticker} #${a.rank} — B not indexed` };
  if (b && !a) return { pick: assetBId, reason: `🟢 ${b.ticker} #${b.rank} — A not indexed` };

  return { pick: assetAId, reason: `⚪️ A (default)` };
}

// ── Telegram ─────────────────────────────────────────────────────────────
async function sendTelegram(text) {
  try {
    await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ 
        chat_id: TELEGRAM_CHAT, 
        text, 
        parse_mode: 'HTML', 
        link_preview_options: { is_disabled: true } 
      }),
    });
  } catch (e) {
    log(`Telegram error: ${e.message}`);
  }
}

// ── Vote Engine ──────────────────────────────────────────────────────────
async function performVote(accountId) {
  log('🗳️  Starting vote', accountId);

  const demandMap = await fetchDemandMap(accountId);

  // Get current round
  const round = await apiCall('/listing-round', accountId);
  
  let status, roundId, fixtures, isPreview;

  // Parse response
  if (round.preview && round.preview.id) {
    isPreview = true;
    roundId = round.preview.id;
    status = 'LOCKED';
    fixtures = round.preview.options || round.preview.decisions || [];
  } else if (round.round && round.round.id) {
    status = round.round.status;
    roundId = round.round.id;
    fixtures = round.round.decisions || round.round.fixtures || [];
  } else {
    // No active round/preview → need to start
    log(`⏳ No active round, starting...`, accountId);
    await apiCall('/listing-round', accountId, { method: 'POST', body: {} });
    log('✅ Round started, waiting 5s...', accountId);
    await sleep(5000);
    return performVote(accountId); // retry
  }

  log(`Status: ${status}, fixtures: ${fixtures.length}`, accountId);

  // Check status
  if (['SUBMITTED', 'SETTLEMENT_PENDING', 'SETTLED'].includes(status)) {
    log('ℹ️  Already submitted', accountId);
    return { success: true, note: 'Already submitted', accountId };
  }

  if (status !== 'LOCKED' && !isPreview) {
    log(`⏳ Round not open yet: ${status}`, accountId);
    log('🚀 Attempting to start round...', accountId);
    await apiCall('/listing-round', accountId, { method: 'POST' });
    log('✅ Round started, waiting 5s...', accountId);
    await sleep(5000);
    return performVote(accountId); // retry
  }

  // Build picks
  if (fixtures.length === 0) {
    throw new Error('No fixtures');
  }

  const picks = [];
  const reasons = [];

  for (const fixture of fixtures) {
    const decisionId = fixture.listingDecisionId || fixture.decisionId || fixture.id;
    const assetAId = fixture.assetAId || fixture.optionA?.assetId;
    const assetBId = fixture.assetBId || fixture.optionB?.assetId;

    if (!assetAId || !assetBId) continue;

    const { pick, reason } = pickByDemand(assetAId, assetBId, demandMap);
    picks.push({ roundDecisionId: decisionId, assetId: pick });
    reasons.push(reason);
  }

  log(`Submitting ${picks.length} picks...`, accountId);

  // Submit
  const payload = {
    previewId: roundId,
    picks: picks.map(p => ({
      listingDecisionId: p.roundDecisionId,
      assetId: p.assetId,
    })),
  };

  await apiCall('/listing-round/submit', accountId, {
    method: 'POST',
    body: payload,
  });

  log('✅ Vote submitted!', accountId);

  return { success: true, picks: picks.length, reasons, accountId };
}

// ── Multi-Account Vote ───────────────────────────────────────────────────
async function voteAll() {
  const accounts = listAccounts();
  log(`📋 Found ${accounts.length} accounts: ${accounts.join(', ')}`);

  if (accounts.length === 0) {
    log('❌ No accounts found in sessions/');
    return;
  }

  const results = [];

  for (const accountId of accounts) {
    const hourKey = new Date().toISOString().substring(0, 13);
    const state = loadState(accountId);

    if (state.lastVotedHour === hourKey) {
      log(`Skip (already voted this hour)`, accountId);
      results.push({ accountId, skipped: true });
      continue;
    }

    try {
      const result = await performVote(accountId);
      
      state.lastVotedHour = hourKey;
      state.lastVotedAt = new Date().toISOString();
      saveState(accountId, state);

      results.push(result);

      // Send notif per-account
      if (result.reasons) {
        const notif = `✅ <b>${accountId} — vote terkirim</b>
🎯 <b>${result.picks} duel</b>

${result.reasons.join('\n')}`;

        await sendTelegram(notif);
      }

    } catch (err) {
      log(`❌ Vote failed: ${err.message}`, accountId);
      results.push({ accountId, error: err.message });

      if (err.message === 'SESSION_EXPIRED') {
        await sendTelegram(`🔑 <b>${accountId} — Session Expired</b>\n\nUpdate cookie: /cookie ${accountId} eyJ...`);
      }
    }

    await sleep(2000); // delay antar akun
  }

  // Summary
  const success = results.filter(r => r.success).length;
  const skipped = results.filter(r => r.skipped).length;
  const failed = results.filter(r => r.error).length;

  log(`📊 Summary: ${success} success, ${skipped} skipped, ${failed} failed`);

  if (failed > 0) {
    const failedAccounts = results.filter(r => r.error).map(r => `${r.accountId}: ${r.error}`).join('\n');
    await sendTelegram(`⚠️ <b>Vote Summary</b>\n\n✅ ${success} success\n⏭️ ${skipped} skipped\n❌ ${failed} failed\n\n${failedAccounts}`);
  }
}

// ── Main ─────────────────────────────────────────────────────────────────
const main = async () => {
  const targetAccount = process.argv[2] || process.env.ACCOUNT;

  if (targetAccount) {
    // Single account vote
    try {
      const result = await performVote(targetAccount);
      log(`Success: ${JSON.stringify(result)}`);
      process.exit(0);
    } catch (err) {
      log(`❌ Failed: ${err.message}`);
      process.exit(1);
    }
  } else {
    // Vote all accounts
    await voteAll();
    process.exit(0);
  }
};

main();
