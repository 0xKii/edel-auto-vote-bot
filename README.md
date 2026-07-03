# 🤖 Edel Runway Desk - Auto Vote Bot

Bot otomatis untuk daily vote pada **Listing Calls** di [Edel Finance Runway Desk](https://runway.edel.finance/listing-calls).

## ✨ Features

- **Pure HTTP API** — No browser automation, 10x lebih ringan dari Playwright
- **Multi-Account Support** — Scale sampai 100+ akun (15 MB RAM per akun)
- **Demand-Index Strategy** — Smart picks berdasar rank & win-rate historis
- **Rich Telegram Notifications** — Emoji, rank, WR% per decision
- **Auto-Vote Cron** — Tiap 10 menit, 1x per window
- **Telegram Commands** — `/status`, `/retry`, `/cookie` untuk manage akun

## 📋 Prerequisites

- **Node.js v18+** → [Download](https://nodejs.org/)
- **Akun Runway Desk** → [Register](https://runway.edel.finance/register)
- **PM2** (recommended) → `npm install -g pm2`

## 🚀 Quick Start

### 1. Clone & Install

```bash
git clone https://github.com/0xKii/edel-auto-vote-bot.git
cd edel-auto-vote-bot
npm install
```

### 2. Setup Directories

```bash
mkdir -p sessions states
```

### 3. Configure Telegram Bot (Opsional)

1. Buka Telegram, cari **@BotFather**
2. Kirim `/newbot` → ikuti instruksi → dapat **Bot Token**
3. Buka bot kamu, kirim pesan apa saja (misal: "hello")
4. Buka di browser: `https://api.telegram.org/bot<TOKEN>/getUpdates`
5. Cari `"chat":{"id": 123456789}` → itu **Chat ID** kamu
6. Update `TELEGRAM_BOT` token di `vote-api-multi.mjs` & `listener-multi.mjs`
7. Update `TELEGRAM_CHAT` di `vote-api-multi.mjs`

### 4. Add Session Cookie

**Via Telegram Bot:**
```
/cookie main eyJ2IjoxLCJwIjp7ImVuZ...
```

**Manual:**
```bash
# Extract cookie dari browser (F12 → Application → Cookies → edel_session)
echo "edel_session=eyJ2IjoxLCJwIjp7ImVuZ..." > sessions/main.json
```

### 5. Run dengan PM2

```bash
# Start vote engine (auto-vote tiap 10 menit)
pm2 start vote-api-multi.mjs --name edel-vote --cron "*/10 * * * *" --no-autorestart

# Start Telegram listener (optional)
pm2 start listener-multi.mjs --name edel-listener

# Save config
pm2 save
```

### Manual Run (Testing)

```bash
# Vote single account
ACCOUNT=main node vote-api-multi.mjs

# Vote all accounts
node vote-api-multi.mjs
```

## 📁 Folder Structure

```
edel/
├── sessions/              # Session per-akun (GIT-IGNORED)
│   ├── main.json         # Cookie akun utama
│   ├── akun2.json        # Cookie akun 2
│   └── ...
├── states/                # State tracking per-akun (GIT-IGNORED)
│   ├── main.json         # Last vote time
│   └── ...
├── vote-api-multi.mjs     # 🔥 Vote engine (Pure HTTP API)
├── listener-multi.mjs     # 📨 Telegram bot listener
├── vote-v2.mjs            # 🌐 Fallback Playwright engine (legacy)
├── session-listener-v4.mjs # 📨 Single-account listener (legacy)
├── package.json
└── README.md
```

## 📨 Telegram Commands

Bot listener mendukung multi-account management via Telegram:

### `/status`
List semua akun + last vote time
```
📊 Edel Multi-Account Status

Accounts (3):
main: N/A
akun2: 14.25 WIT
akun3: 14.26 WIT

Commands:
/retry account — Force vote
/cookie account token — Update session
```

### `/retry <account>`
Force vote 1 akun (ignore hourly lock)
```
/retry main
/retry akun2
```

### `/cookie <account> <token>`
Update session cookie untuk akun tertentu
```
/cookie main eyJ2IjoxLCJwIjp7ImVuZ...
/cookie akun2 eyJ2IjoxLCJwIjp7ImVuZ...
```

## ⚙️ Configuration

Edit langsung di file `vote-api-multi.mjs`:

```js
const BASE_URL = 'https://runway.edel.finance';
const TELEGRAM_BOT = 'YOUR_BOT_TOKEN'; // Bot token dari @BotFather
const TELEGRAM_CHAT = '1551217576';     // Chat ID Telegram kamu
const SESSIONS_DIR = './sessions';
const STATE_DIR = './states';
```

## 🎯 Strategy: Demand-Index

Bot menggunakan **demand-index API** (`/demand-index`) untuk pick asset:

1. Fetch ranking 52 assets (rank 1 = most wins)
2. Per decision (A vs B):
   - Pilih asset dengan **rank lebih kecil** (rank 1 > rank 50)
   - Tie-break: pilih **win-rate lebih tinggi**
   - Fallback: pilih A (kalau keduanya ga ada di index)

**Contoh:**
```
🟢 NVDA #1 (92.7% WR) > LRCX #45
🟢 META #6 (81.9% WR) > NDX #11
```

## 📊 Resource Usage

### Pure HTTP API (Current)
- **Memory:** ~15 MB per akun
- **CPU:** <5%
- **Scale:** 100 akun = **~1.5 GB RAM** ✅

### Playwright (Legacy, deprecated)
- **Memory:** ~150 MB per akun
- **CPU:** 30-50%
- **Scale:** 100 akun = **~15 GB RAM** 💀

## 🛠️ Troubleshooting

### "SESSION_EXPIRED"
Cookie `edel_session` sudah expired.
→ Login ulang di browser → F12 → copy cookie → `/cookie main eyJ...`

### "No round available"
Belum ada listing call window yang terbuka.
→ Bot akan otomatis coba lagi di cron berikutnya.

### Telegram tidak kirim notif
1. Pastikan `TELEGRAM_BOT` dan `TELEGRAM_CHAT` sudah diisi
2. Test manual: `curl -X POST "https://api.telegram.org/bot<TOKEN>/sendMessage" -d "chat_id=<CHAT_ID>&text=test"`

### Debug mode
```bash
# Run manual untuk lihat log lengkap
ACCOUNT=main node vote-api-multi.mjs
```

## 📜 Disclaimer

> Bot ini dibuat untuk keperluan edukasi. Penggunaan automasi mungkin melanggar
> Terms & Conditions dari Edel Finance. Gunakan dengan risiko sendiri.

## 📝 License

MIT

---

**Made with ❤️ by Comatoze | HCA** ⚡
