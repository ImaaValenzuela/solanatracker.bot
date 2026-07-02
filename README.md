# 🤖 Solana Meme Token Tracker Bot & Dashboard

A real-time Telegram bot that monitors and alerts meme token buy/sell trades on Solana for a specific wallet, coupled with a beautiful, lightweight **Web Dashboard** to monitor the bot's status and logs in real-time.

---

## ⚡ Real-time Detection & RPC Delay

| RPC Provider | Estimated Delay | Cost |
|--------------|-----------------|------|
| Solana Public RPC | 2–5 seconds | Free |
| Helius (free tier) | ~500ms–1s | Free (100k requests/day) |
| Helius (paid tier) | ~300ms | ~$50/month |
| QuickNode | ~200–300ms | ~$50/month |

> **Note:** The delay is not a code limitation — it depends 100% on the RPC node speed. The bot does not apply any artificial cooldowns.

---

## ✨ Features

- **Real-time Tracking**: Listens to Solana transaction logs via WebSocket subscriptions.
- **DEX Support**: Auto-detects trades on Raydium, Raydium CLMM, Jupiter, Orca, Serum, Phoenix, Pump.fun, Pump.fun AMM, and Moonshot.
- **Token Filtering**: Ignores stables/system assets (SOL, USDC, USDT, mSOL, etc.) to keep alerts clean.
- **Group Migration Handling**: Automatically detects if a Telegram chat upgrades to a supergroup and updates the `.env` configuration file dynamically.
- **Web Dashboard**: An elegant, local-first web interface to monitor bot status, view real-time transaction history, inspect logs, and toggle tracking.

---

## 🚀 Setup & Installation

### 1. Install Dependencies
```bash
npm install
```

### 2. Configure Telegram Bot
1. Open Telegram and search for `@BotFather`
2. Send `/newbot` and follow the steps to obtain your **API Token**
3. Create a Group/Channel, add your bot as an administrator, and get the **Chat ID** (negative number) by adding `@userinfobot` to the chat.

### 3. Setup Configuration
Copy the template and fill in your keys:
```bash
cp .env.example .env
```
Edit `.env` and configure `TELEGRAM_TOKEN` and `TELEGRAM_CHAT_ID`.

### 4. Get a Free RPC URL (Recommended)
1. Go to [Helius](https://helius.dev)
2. Sign up for a free developer account
3. Copy your HTTP & WS RPC URLs and add them to `.env`

---

## 💻 Running the Bot

### Start the Bot (Core)
```bash
npm start
```

### Run in Development Mode (Auto-reload)
```bash
npm run dev
```

### Run the Web Dashboard
Just open `dashboard/index.html` in your web browser. By default, it will attempt to connect to the local WebSocket server at `ws://localhost:3001` started by the bot.

---

## 📨 Example Alert Message

```text
🚨 COMPRA DETECTADA 🚨

👛 Wallet: 4Be9Cvxq...a7t

🪙 Token: BONK (Bonk)
📬 Mint: DezXAZ8z7Pn...
💰 Compró: 1.5M BONK ≈ $45.20
💸 Gastó: 0.2500 SOL
📈 Precio: $0.000030
📊 DEX: Jupiter

🔗 Ver TX | 🔎 Ver Token
⏱ 14:32:07
```

## 🛠️ Development & Contribution Workflow

To keep the codebase stable and make contributing clean, we enforce these guidelines:

### 1. Branch Naming Conventions
Always create a new branch for your work. Name it using this format:
- `feat/feature-name` (e.g., `feat/add-multi-wallet`)
- `fix/bug-fix-name` (e.g., `fix/ws-ping-timeout`)
- `docs/documentation-update` (e.g., `docs/add-cicd-info`)
- `refactor/refactor-name` (e.g., `refactor/bot-state-clean`)
- `ci/cicd-setup` (e.g., `ci/add-eslint-workflow`)

### 2. Conventional Commits (PR Titles)
We enforce the [Conventional Commits specification](https://www.conventionalcommits.org/) on all Pull Request titles. When PRs are squashed and merged, the PR title becomes the squash commit message on `main`.

Format: `<type>: <description>`

- **Example**: `feat: support tracking multiple wallets`
- **Example**: `fix: reconnect WebSocket on connection drop`

Types available: `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `revert`.

### 3. CI/CD Guardrails & Pull Requests
- **No Direct Push to Main**: All updates must be made via Pull Requests. Direct pushes to `main` are disabled on GitHub.
- **Automated Syntax & Lint Checks**: Every Pull Request triggers a GitHub Actions pipeline (`CI`) that installs dependencies and runs `npm run lint`.
- **Title Validation**: The `PR Lint` workflow checks if your PR title follows Conventional Commits.
- **Local Check**: Always run `npm run lint` locally before opening your PR.

---

## 🗺️ Roadmap & Build-in-Public Goals

- [x] Core Telegram Bot tracking engine
- [x] Stablecoin filter & DEX classification
- [x] Web Dashboard UI with live logs & trade alerts (Migrated from Electron)
- [ ] Support tracking multiple wallets simultaneously (Multi-wallet configuration)
- [ ] Integrate a secure Copy Trading execution module (isolated trades, safety limits)
- [ ] Add Discord Webhook notifications

We are building this project in public! Join us, submit issues, or open a Pull Request. Check out [CONTRIBUTING.md](CONTRIBUTING.md) to get started! 🚀

---

## 🛡️ License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.
