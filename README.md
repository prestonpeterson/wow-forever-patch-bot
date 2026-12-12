# WoW: Forever Patch Notes Discord Bot

Automatically checks **Official Blizzard Forums Blue Posts** for **World of Warcraft: Forever** patch notes, hotfixes, raid/consumable adjustments, and class tuning announcements, and posts a clean summary with top highlights + a direct link to the full forum post in your Discord channel.

- **100% online & free** on GitHub Actions (zero server needed)
- **Zero npm dependencies** (pure Node.js 20+/22 using built-in `fetch`)
- **Direct per-post links**: every daily hotfix reply and tuning announcement links straight to that exact Blizzard Blue Post
- **Smart Blue Post filtering**: catches Developer/CM hotfixes, class tuning, and gameplay adjustments while ignoring podcasts, billing/outage threads, and casual CM banter replies
- **No historical spam**: automatically seeds existing posts on first run

---

## Quick Setup (GitHub Actions + Discord Webhook)

### 1. Create a Discord Webhook
1. Open Discord and go to the server & channel where you want patch notes posted.
2. Click the **gear icon (Edit Channel)** → **Integrations** → **Webhooks** → **New Webhook**.
3. Give it a name (e.g., `WoW: Forever Patch Notes`) and click **Copy Webhook URL**.

### 2. Add your Discord Webhook URL as a GitHub Secret
1. Open your GitHub repository → **Settings** → **Secrets and variables** → **Actions**.
2. Under **Repository secrets**, click **New repository secret**:
   - **Name:** `DISCORD_WEBHOOK_URL`
   - **Secret:** paste your Discord Webhook URL.
3. Click **Add secret**.

*(Optional)* Under the **Variables** tab on that same page, you can add `DISCORD_MENTION` (e.g. `<@&123456789012345678>`) to ping a role when updates drop.

### 3. Test it
Go to **Actions** → **Check WoW Forever Patch Notes** → **Run workflow** → choose `test-latest` to post the newest WoW: Forever Blue Post immediately.

---

## Local Commands

Requires Node.js 20+ (no `npm install` needed):

```bash
# Preview what would be posted right now (does not post to Discord or edit state.json)
npm run dry-run

# Send the single latest Blue Post to your Discord Webhook (copy .env.example to .env first)
npm run test-latest

# Seed data/state.json with all currently published Blue Posts without posting
npm run seed

# Run one normal check cycle
npm start

# Run unit tests
npm test
```

## Source Monitored

- **Official Blizzard Forums — Blue Tracker** (`https://us.forums.blizzard.com/en/wow/groups/blizzard-tracker/posts.json`)  
  Monitors Community Manager and WoW Developer posts in the official `WoW: Forever` forum categories (`346`, `347`, `348`, `349`, `352`) for hotfixes, patch notes, class tuning, raid/consumable adjustments, and gameplay changes.
