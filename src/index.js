import fs from 'node:fs/promises';
import path from 'node:path';
import { fetchBlizzardForumUpdates } from './blizzardForums.js';
import { ROOT_DIR } from './config.js';
import { buildDiscordPayload, sendDiscordWebhook } from './discord.js';
import {
  isForumPostUnseen,
  loadState,
  recordForumPostSeen,
  saveState,
} from './state.js';

async function loadDotEnv() {
  const envPath = path.join(ROOT_DIR, '.env');
  try {
    const raw = await fs.readFile(envPath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      let val = trimmed.slice(eq + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (!(key in process.env)) {
        process.env[key] = val;
      }
    }
  } catch (err) {
    if (err.code !== 'ENOENT') {
      console.warn(`[env] Could not read .env: ${err.message}`);
    }
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseFlags(argv) {
  const args = new Set(argv.slice(2));
  return {
    dryRun: args.has('--dry-run'),
    seedOnly: args.has('--seed'),
    testLatest: args.has('--test-latest'),
  };
}

function printPreview(item, payload) {
  const embed = payload.embeds[0];
  console.log('\n============================================================');
  console.log(`[blizzard-forums] ${embed.title}`);
  console.log(`Author: ${embed.author?.name}`);
  console.log(`URL:    ${embed.url}`);
  console.log(`Date:   ${embed.timestamp}`);
  if (embed.fields?.length) {
    for (const f of embed.fields) {
      console.log(`${f.name}: ${f.value}`);
    }
  }
  console.log('------------------------------------------------------------');
  console.log(embed.description);
  console.log('============================================================');
}

async function main() {
  await loadDotEnv();
  const flags = parseFlags(process.argv);
  const webhookUrl = (process.env.DISCORD_WEBHOOK_URL || '').trim();
  const mention = (process.env.DISCORD_MENTION || '').trim();
  const postLatestOnInit =
    String(process.env.POST_LATEST_ON_INIT || '').toLowerCase() === 'true';

  const state = await loadState();
  const knownForumPostIds =
    flags.testLatest || flags.dryRun
      ? new Set()
      : new Set(Object.keys(state.seenForumPosts));

  console.log(
    `[Tracker] Checking Blizzard Forums Blue Posts... (mode: ${
      flags.dryRun
        ? 'dry-run'
        : flags.seedOnly
          ? 'seed'
          : flags.testLatest
            ? 'test-latest'
            : 'scheduled'
    })`
  );

  const forums = await fetchBlizzardForumUpdates(knownForumPostIds);
  const substantiveForums = forums.filter((p) => !p.skippedChatter);
  const chatterForums = forums.filter((p) => p.skippedChatter);

  console.log(
    `[Tracker] Found ${substantiveForums.length} substantive Blue Post(s) (${chatterForums.length} minor reply skipped).`
  );

  // Mode 1: --test-latest (send the single newest Blue Post to verify Discord Webhook)
  if (flags.testLatest) {
    const sorted = [...substantiveForums].sort(
      (a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime()
    );
    if (sorted.length === 0) {
      console.log('[Tracker] No WoW: Forever Blue Posts found to test.');
      return;
    }
    const latest = sorted[0];
    const payload = buildDiscordPayload(latest, { mention });
    printPreview(latest, payload);
    if (!webhookUrl) {
      throw new Error('Set DISCORD_WEBHOOK_URL to run --test-latest.');
    }
    await sendDiscordWebhook(webhookUrl, payload);
    console.log(`[Tracker] Sent test post to Discord: "${latest.title}"`);
    return;
  }

  // Mode 2: First-run seeding (or explicit --seed) so we never spam historical notes
  if (flags.seedOnly || (!state.initialized && !flags.dryRun)) {
    let stateChanged = !state.initialized;
    const sorted = [...substantiveForums].sort(
      (a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime()
    );

    for (const item of substantiveForums) {
      recordForumPostSeen(item, state);
      stateChanged = true;
    }
    for (const chatter of chatterForums) {
      recordForumPostSeen(chatter, state);
      stateChanged = true;
    }

    state.initialized = true;

    if (!flags.seedOnly && postLatestOnInit && sorted.length > 0 && webhookUrl) {
      const latest = sorted[0];
      const payload = buildDiscordPayload(latest, { mention });
      await sendDiscordWebhook(webhookUrl, payload);
      console.log(`[Tracker] Initialized state and posted latest Blue Post: "${latest.title}"`);
    } else {
      console.log(
        `[Tracker] Initialized state with ${substantiveForums.length} Blue Post(s) (no historical spam sent).`
      );
    }

    if (stateChanged) {
      await saveState(state);
    }
    return;
  }

  // Mode 3: Normal check (or --dry-run)
  let stateChanged = false;

  for (const chatter of chatterForums) {
    if (isForumPostUnseen(chatter, state)) {
      recordForumPostSeen(chatter, state);
      stateChanged = true;
    }
  }

  const toPost = substantiveForums
    .filter((item) => isForumPostUnseen(item, state))
    .sort((a, b) => new Date(a.publishedAt).getTime() - new Date(b.publishedAt).getTime());

  if (toPost.length === 0) {
    console.log('[Tracker] No new WoW: Forever Blue Posts.');
    if (!flags.dryRun && stateChanged) {
      await saveState(state);
    }
    return;
  }

  console.log(`[Tracker] ${toPost.length} new Blue Post(s) ready to post.`);

  if (!flags.dryRun && !webhookUrl) {
    throw new Error('DISCORD_WEBHOOK_URL is not set.');
  }

  for (let i = 0; i < toPost.length; i += 1) {
    const item = toPost[i];
    const payload = buildDiscordPayload(item, { mention });

    if (flags.dryRun) {
      printPreview(item, payload);
      continue;
    }

    await sendDiscordWebhook(webhookUrl, payload);
    console.log(`[Tracker] Posted to Discord: "${item.title}"`);
    recordForumPostSeen(item, state);
    stateChanged = true;

    // Save incrementally after each successful post so a crash mid-batch never double-posts
    await saveState(state);

    if (i < toPost.length - 1) {
      await sleep(1200);
    }
  }

  if (!flags.dryRun && stateChanged) {
    await saveState(state);
  }
}

main().catch((err) => {
  console.error('[Tracker] Fatal error:', err.message || err);
  process.exitCode = 1;
});
