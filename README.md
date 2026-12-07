# WoW: Forever Patch Notes Discord Bot

Automatically checks **Official Blizzard News** and **Official Blizzard Forums Blue Posts** for **World of Warcraft: Forever** patch notes, hotfixes, and class tuning announcements, and posts a clean summary with top highlights + a link to the full notes in your Discord channel.

- **100% online & free** on GitHub Actions (checks every 15 minutes, zero server needed)
- **Zero npm dependencies** (pure Node.js 20+/22 using built-in `fetch`)
- **Rolling hotfix detection**: detects when Blizzard updates an existing `WoW: Forever Hotfixes` article in place with new dated entries
- **Smart Blue Post filtering**: catches Developer/CM tuning posts (like *Class Tuning Incoming*) while ignoring casual CM chatter replies and billing/marketing threads
- **Cross-source deduplication**: avoids double-posting when Blizzard mirrors the exact same daily hotfixes to both Blizzard News and the Forums
- **No historical spam**: automatically seeds existing posts on first run

---

## Quick Setup (GitHub Actions + Discord Webhook)

### 1. Create a Discord Webhook
1. Open Discord and go to the server & channel where you want patch notes posted.
2. Click the **gear icon (Edit Channel)** → **Integrations** → **Webhooks** → **New Webhook**.
3. Give it a name (e.g., `WoW: Forever Patch Notes`) and click **Copy Webhook URL**.

### 2. Push this project to a GitHub repository
Create a new GitHub repository (private or public — both work for free) and push this folder to it:

```bash
git init
git add .
git commit -m "Initial commit: WoW Forever patch notes tracker"
git branch -M main
git remote add origin https://github.com/<YOUR_USERNAME>/<YOUR_REPO>.git
git push -u origin main
```

### 3. Add your Discord Webhook URL as a GitHub Secret
1. Open your GitHub repository → **Settings** → **Secrets and variables** → **Actions**.
2. Under **Repository secrets**, click **New repository secret**:
   - **Name:** `DISCORD_WEBHOOK_URL`
   - **Secret:** paste the Discord Webhook URL you copied in Step 1.
3. Click **Add secret**.

*(Optional)* Under the **Variables** tab on that same page, you can also add:
- `DISCORD_MENTION` — e.g. `<@&123456789012345678>` if you want the bot to ping a specific Discord role when patch notes drop.

### 4. Test it immediately!
1. Go to your GitHub repo's **Actions** tab → click **Check WoW Forever Patch Notes**.
2. Click **Run workflow** → change **Run mode** to `test-latest` → click **Run workflow**.
3. Within ~15 seconds, the newest WoW: Forever patch note or Blue Post will appear in your Discord channel!
4. Run the workflow once more in `normal` mode (or just wait up to 15 minutes) to initialize `data/state.json`. From then on, GitHub Actions will check automatically every 15 minutes and post any new WoW: Forever updates.

---

## Local Commands

Requires Node.js 20+ (no `npm install` needed):

```bash
# Preview what would be posted right now (does not post to Discord or edit state.json)
npm run dry-run

# Send the single latest patch note to your Discord Webhook (copy .env.example to .env first)
npm run test-latest

# Seed data/state.json with all currently published items without posting
npm run seed

# Run one normal check cycle
npm start

# Run unit tests
npm test
```

## Sources Monitored

1. **Blizzard News API** (`https://news.blizzard.com/en-us/api/news/world-of-warcraft`)  
   Filters for WoW: Forever hotfixes, patch notes, content update notes, and class tuning articles (excluding podcasts, comics, short stories, and WoW Weekly).
2. **Blizzard Forums Blue Tracker** (`https://us.forums.blizzard.com/en/wow/groups/blizzard-tracker/posts.json`)  
   Monitors Community Manager and WoW Developer posts in the official `WoW: Forever` forum categories (`346`, `347`, `348`, `349`, `352`).

> **Note on GitHub Actions inactivity:** GitHub automatically pauses scheduled workflows on repositories with no git activity for 60 days. Since `data/state.json` is committed automatically whenever Blizzard posts patch notes, active patching naturally keeps the workflow alive.
