import fs from 'node:fs/promises';
import path from 'node:path';
import { fetchBlizzardForumUpdates } from './blizzardForums.js';
import { fetchBlizzardNewsUpdates } from './blizzardNews.js';
import { ROOT_DIR } from './config.js';
import { buildDiscordPayload, sendDiscordWebhook } from './discord.js';
import {
  findDuplicateFingerprint,
  isForumPostUnseen,
  isNewsItemUnseen,
  loadState,
  recordItemSeen,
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
  console.log(`[${item.source}] ${embed.title}`);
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

async function fetchAllSources(knownForumPostIds) {
  const results = { news: [], forums: [], errors: [] };

  const [newsRes, forumRes] = await Promise.allSettled([
    fetchBlizzardNewsUpdates(),
    fetchBlizzardForumUpdates(knownForumPostIds),
  ]);

  if (newsRes.status === 'fulfilled') {
    results.news = newsRes.value;
  } else {
    console.error(`[BlizzardNews] Fetch failed: ${newsRes.reason?.message || newsRes.reason}`);
    results.errors.push(newsRes.reason);
  }

  if (forumRes.status === 'fulfilled') {
    results.forums = forumRes.value;
  } else {
    console.error(`[BlizzardForums] Fetch failed: ${forumRes.reason?.message || forumRes.reason}`);
    results.errors.push(forumRes.reason);
  }

  if (results.errors.length === 2) {
    throw new Error('Both Blizzard News and Blizzard Forums fetches failed.');
  }

  return results;
}

async function main() {
  await loadDotEnv();
  const flags = parseFlags(process.argv);
  const webhookUrl = (process.env.DISCORD_WEBHOOK_URL || '').trim();
  const mention = (process.env.DISCORD_MENTION || '').trim();
  const postLatestOnInit =
    String(process.env.POST_LATEST_ON_INIT || '').toLowerCase() === 'true';

  const state = await loadState();
  const knownForumPostIds = flags.testLatest || flags.dryRun
    ? new Set()
    : new Set(Object.keys(state.seenForumPosts));

  console.log(
    `[Tracker] Checking Blizzard News and Forums Blue Posts... (mode: ${
      flags.dryRun
        ? 'dry-run'
        : flags.seedOnly
          ? 'seed'
          : flags.testLatest
            ? 'test-latest'
            : 'scheduled'
    })`
  );

  const { news, forums } = await fetchAllSources(knownForumPostIds);
  const substantiveForums = forums.filter((p) => !p.skippedChatter);
  const chatterForums = forums.filter((p) => p.skippedChatter);

  console.log(
    `[Tracker] Found ${news.length} WoW: Forever news item(s) and ${substantiveForums.length} substantive Blue Post(s) (${chatterForums.length} minor reply skipped).`
  );

  // Mode 1: --test-latest (send the single newest item to verify Discord Webhook)
  if (flags.testLatest) {
    const allItems = [...news, ...substantiveForums].sort(
      (a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime()
    );
    if (allItems.length === 0) {
      console.log('[Tracker] No WoW: Forever patch notes found to test.');
      return;
    }
    const latest = allItems[0];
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
    const allSubstantive = [...news, ...substantiveForums].sort(
      (a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime()
    );

    for (const item of news) {
      recordItemSeen(item, state, { recordFingerprint: true });
      stateChanged = true;
    }
    for (const item of substantiveForums) {
      recordItemSeen(item, state, { recordFingerprint: true });
      stateChanged = true;
    }
    for (const chatter of chatterForums) {
      recordItemSeen(chatter, state, { recordFingerprint: false });
      stateChanged = true;
    }

    state.initialized = true;

    if (!flags.seedOnly && postLatestOnInit && allSubstantive.length > 0 && webhookUrl) {
      const latest = allSubstantive[0];
      const payload = buildDiscordPayload(latest, { mention });
      await sendDiscordWebhook(webhookUrl, payload);
      console.log(`[Tracker] Initialized state and posted latest item: "${latest.title}"`);
    } else {
      console.log(
        `[Tracker] Initialized state with ${news.length} news and ${substantiveForums.length} Blue Post(s) (no historical spam sent).`
      );
    }

    if (stateChanged) {
      await saveState(state);
    }
    return;
  }

  // Mode 3: Normal check (or --dry-run)
  let stateChanged = false;

  // Record skipped chatter replies so we don't keep fetching their post JSON
  for (const chatter of chatterForums) {
    if (isForumPostUnseen(chatter, state)) {
      recordItemSeen(chatter, state, { recordFingerprint: false });
      stateChanged = true;
    }
  }

  // Collect unseen items (Blizzard News first so it takes precedence when mirrored on Forums)
  const unseenNews = news
    .filter((item) => isNewsItemUnseen(item, state))
    .sort((a, b) => new Date(a.publishedAt).getTime() - new Date(b.publishedAt).getTime());

  const unseenForums = substantiveForums
    .filter((item) => isForumPostUnseen(item, state))
    .sort((a, b) => new Date(a.publishedAt).getTime() - new Date(b.publishedAt).getTime());

  const candidateQueue = [...unseenNews, ...unseenForums];
  const toPost = [];

  // Working copy of fingerprints so duplicates within the same run are also caught
  const tempState = {
    recentFingerprints: [...state.recentFingerprints],
  };

  for (const item of candidateQueue) {
    const dup = findDuplicateFingerprint(item, tempState);
    if (dup) {
      console.log(
        `[Tracker] Skipping cross-source duplicate "${item.title}" (${item.source}) — already covered by "${dup.title}" (${dup.source}).`
      );
      if (!flags.dryRun) {
        recordItemSeen(item, state, { recordFingerprint: false });
        stateChanged = true;
      }
      continue;
    }

    toPost.push(item);
    tempState.recentFingerprints.push({
      source: item.source,
      title: item.title,
      dateLabel: item.dateLabel || null,
      hash: item.contentHash,
      tokens: item.tokens || [],
      postedAt: item.publishedAt || new Date().toISOString(),
    });
  }

  // Sort final outgoing posts chronologically (oldest -> newest)
  toPost.sort(
    (a, b) => new Date(a.publishedAt).getTime() - new Date(b.publishedAt).getTime()
  );

  if (toPost.length === 0) {
    console.log('[Tracker] No new WoW: Forever patch notes or Blue Posts.');
    if (!flags.dryRun && stateChanged) {
      await saveState(state);
    }
    return;
  }

  console.log(`[Tracker] ${toPost.length} new update(s) ready to post.`);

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
    console.log(`[Tracker] Posted to Discord: [${item.source}] "${item.title}"`);
    recordItemSeen(item, state, { recordFingerprint: true });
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
