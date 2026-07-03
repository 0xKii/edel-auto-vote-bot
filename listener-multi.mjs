#!/usr/bin/env node
/**
 * Edel Multi-Account Listener
 * Commands: /cookie <account> <token>, /retry <account>, /status
 */

const TELEGRAM_TOKEN = 'YOUR_BOT_TOKEN_HERE';
const STATE_FILE = './listener-state.json';
const SESSIONS_DIR = './sessions';

import { readFileSync, writeFileSync, existsSync, readdirSync } from 'fs';
import { execSync } from 'child_process';

const log = (m) => console.log(`[${new Date().toISOString()}] ${m}`);

let lastUpdateId = 0;
try {
  const s = JSON.parse(readFileSync(STATE_FILE, 'utf8'));
  lastUpdateId = s.lastUpdateId || 0;
} catch {}

const save = () => writeFileSync(STATE_FILE, JSON.stringify({ lastUpdateId }));

const tg = async (method, body) => {
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 10000);
    const res = await fetch(`https://api.telegram.org/bot${TELEGRAM_TOKEN}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    clearTimeout(timeoutId);
    const json = await res.json();
    if (!json.ok) log(`TG API error: ${method} ${json.description}`);
    return json;
  } catch (e) {
    log(`TG error (${method}): ${e.message}`);
    return { ok: false };
  }
};

// ── Commands ─────────────────────────────────────────────────────────────
const cmdStatus = async (chatId) => {
  const accounts = readdirSync(SESSIONS_DIR).filter(f => f.endsWith('.json')).map(f => f.replace('.json', ''));
  
  let statusLines = [];
  for (const acc of accounts) {
    const stateFile = `./states/${acc}.json`;
    let lastVote = 'N/A';
    try {
      const state = JSON.parse(readFileSync(stateFile, 'utf8'));
      if (state.lastVotedAt) {
        const d = new Date(state.lastVotedAt);
        const wit = new Date(d.getTime() + 2 * 60 * 60 * 1000);
        lastVote = `${String(wit.getUTCHours()).padStart(2,'0')}.${String(wit.getUTCMinutes()).padStart(2,'0')} WIT`;
      }
    } catch {}
    statusLines.push(`<b>${acc}</b>: ${lastVote}`);
  }

  const text = `📊 <b>Edel Multi-Account Status</b>

<b>Accounts (${accounts.length}):</b>
${statusLines.join('\n')}

Commands:
/retry <i>account</i> — Force vote
/cookie <i>account token</i> — Update session`;

  await tg('sendMessage', { chat_id: chatId, text, parse_mode: 'HTML' });
};

const cmdRetry = async (chatId, accountId = 'main') => {
  log(`🔄 Retry triggered: ${accountId}`);
  
  // Reset state
  const stateFile = `./states/${accountId}.json`;
  try {
    writeFileSync(stateFile, '{}');
    log(`State reset: ${accountId}`);
  } catch {}

  await tg('sendMessage', {
    chat_id: chatId,
    text: `🔄 <b>Retry: ${accountId}</b>\n\nStarting vote...`,
    parse_mode: 'HTML',
  });

  // Trigger vote
  try {
    execSync(`cd /root/edel && ACCOUNT=${accountId} timeout 60 node vote-api-multi.mjs > /tmp/vote-${accountId}.log 2>&1 &`, { encoding: 'utf8', timeout: 1000 });
    log(`Vote triggered: ${accountId}`);
  } catch (e) {
    log(`Retry failed: ${e.message}`);
    await tg('sendMessage', { chat_id: chatId, text: `❌ Retry failed: ${e.message}` });
  }
};

const cmdCookie = async (chatId, accountId, cookieValue) => {
  try {
    const file = `${SESSIONS_DIR}/${accountId}.json`;
    const cookie = cookieValue.includes('edel_session=') ? cookieValue : `edel_session=${cookieValue}`;
    writeFileSync(file, cookie);
    log(`Cookie saved: ${accountId}`);
    
    await tg('sendMessage', {
      chat_id: chatId,
      text: `✅ <b>Cookie saved: ${accountId}</b>\n\nTest: /retry ${accountId}`,
      parse_mode: 'HTML',
    });
  } catch (e) {
    await tg('sendMessage', { chat_id: chatId, text: `❌ Save failed: ${e.message}` });
  }
};

// ── Main Loop ────────────────────────────────────────────────────────────
log('👂 Edel Multi-Account Listener started');

while (true) {
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 20000);
    const res = await fetch(`https://api.telegram.org/bot${TELEGRAM_TOKEN}/getUpdates?offset=${lastUpdateId + 1}&timeout=15`, { signal: controller.signal });
    clearTimeout(timeoutId);
    const json = await res.json();

    if (!json.ok) {
      log(`Poll error: ${json.description}`);
      await new Promise(r => setTimeout(r, 5000));
      continue;
    }

    for (const upd of json.result || []) {
      lastUpdateId = upd.update_id;
      
      if (upd.message?.text) {
        const { chat, text } = upd.message;
        log(`📩 ${chat.id}: ${text.substring(0, 100)}`);

        if (text === '/status' || text === 'status') {
          await cmdStatus(chat.id);
        } else if (text.startsWith('/retry')) {
          const parts = text.split(/\\s+/);
          const accountId = parts[1] || 'main';
          await cmdRetry(chat.id, accountId);
        } else if (text.startsWith('/cookie')) {
          const parts = text.replace(/^\/cookie\s*/i, '').trim().split(/\s+/);
          if (parts.length >= 2) {
            const accountId = parts[0];
            const cookieValue = parts.slice(1).join(' ');
            await cmdCookie(chat.id, accountId, cookieValue);
          } else {
            await tg('sendMessage', {
              chat_id: chat.id,
              text: '❌ Format:\n<code>/cookie main eyJ...</code>\n<code>/cookie akun2 eyJ...</code>',
              parse_mode: 'HTML',
            });
          }
        } else if (text === '/help' || text === '/start') {
          await tg('sendMessage', {
            chat_id: chat.id,
            text: `🤖 <b>Edel Multi-Account Bot</b>

<b>Commands:</b>
/status — List all accounts
/retry <i>account</i> — Force vote
/cookie <i>account token</i> — Update session

<b>Examples:</b>
<code>/retry main</code>
<code>/cookie akun2 eyJ...</code>`,
            parse_mode: 'HTML',
          });
        }
      }
    }

    if ((json.result || []).length > 0) save();
  } catch (e) {
    log(`Loop error: ${e.message}`);
  }
  await new Promise(r => setTimeout(r, 1000));
}
