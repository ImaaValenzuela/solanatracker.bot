# Contributing to Solana Meme Token Tracker Bot 🤖

We are excited that you want to contribute to this project! This is a **Build in Public** project. Here are the guidelines to help you get started.

---

## 🛠️ How Can You Help?

There are many ways to contribute:
1. **Report Bugs**: If you find an issue, search the existing issues. If it's new, open a bug report issue detailing how to reproduce it.
2. **Suggest Features**: Share your ideas for new features or improvements.
3. **Submit Pull Requests (PRs)**: 
   - Fix typos, write tests, or improve documentation.
   - Refactor code or add new features (like support for new DEXs, Multi-wallet tracking, or Copy Trading logic).
   - Help build and style the Web Dashboard.

---

## 🚀 Getting Started (Local Development)

### 1. Fork and Clone
Fork the repository on GitHub, then clone your fork locally:
```bash
git clone https://github.com/YOUR_USERNAME/solana-tracker-bot.git
cd solana-tracker-bot
```

### 2. Install Dependencies
Install dependencies for the core bot:
```bash
npm install
```

### 3. Setup Configuration
Copy the `.env.example` file and configure it:
```bash
cp .env.example .env
```
Fill in your `TELEGRAM_TOKEN` and `TELEGRAM_CHAT_ID`.

### 4. Running the Bot & Dashboard
- **Start the Bot in Development Mode**:
  ```bash
  npm run dev
  ```
- **Open the Dashboard**:
  Open `dashboard/index.html` in your web browser (or serve it locally).

---

## 🤝 Code Style & Guidelines

- **Code Formatting & Linting**: We use ESLint to maintain clean code syntax. Run `npm run lint` locally before opening your PR. The GitHub Actions CI pipeline will automatically run this linter, and passing is a merge requirement.
- **Keep it Simple**: Write clean, readable JavaScript. Avoid overly complex abstractions.
- **Do Not Leak Secrets**: Make sure `.env` is never added to Git. Keep all API keys and Telegram tokens private.
- **Maintain Docs**: If you add or modify a feature, update the `README.md` to explain how it works.
- **Branch Naming**: Always create a new branch for your edits using our prefix conventions: `feat/feature-name`, `fix/bug-fix-name`, `docs/doc-name`, `refactor/refactor-name`, or `ci/ci-setup`.
- **Conventional Commit Titles**: Ensure your Pull Request title conforms to Conventional Commits format (e.g. `feat: support Jupiter aggregator`). This is checked by our automated `PR Lint` workflow.
- **Use the PR Template**: Fill out the Pull Request template checklist when submitting your PR, and attach screenshots or videos of UI updates if modifying the Web Dashboard.

Thank you for your support! Let's build the best open-source Solana tracker together. 🚀
