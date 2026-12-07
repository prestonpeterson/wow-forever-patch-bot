import fs from 'node:fs/promises';
import path from 'node:path';
import {
  MAX_RECENT_FINGERPRINTS,
  MAX_SEEN_ENTRIES,
  STATE_FILE,
} from './config.js';
import { computeTokenOverlap } from './html.js';

const DEDUP_WINDOW_MS = 72 * 60 * 60 * 1000; // 72 hours
const DEDUP_TOKEN_OVERLAP_THRESHOLD = 0.65;

export function createEmptyState() {
  return {
    version: 1,
    initialized: false,
    lastRunAt: null,
    seenNews: {},
    seenForumPosts: {},
    recentFingerprints: [],
  };
}

export async function loadState(filePath = STATE_FILE) {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    return {
      ...createEmptyState(),
      ...parsed,
      seenNews: parsed.seenNews || {},
      seenForumPosts: parsed.seenForumPosts || {},
      recentFingerprints: Array.isArray(parsed.recentFingerprints)
        ? parsed.recentFingerprints
        : [],
    };
  } catch (err) {
    if (err.code === 'ENOENT') {
      return createEmptyState();
    }
    throw err;
  }
}

function pruneRecordByDate(record, maxEntries) {
  const entries = Object.entries(record);
  if (entries.length <= maxEntries) return record;
  entries.sort((a, b) =>
    String(b[1].seenAt || '').localeCompare(String(a[1].seenAt || ''))
  );
  return Object.fromEntries(entries.slice(0, maxEntries));
}

export async function saveState(state, filePath = STATE_FILE) {
  const cleaned = {
    version: 1,
    initialized: Boolean(state.initialized),
    lastRunAt: new Date().toISOString(),
    seenNews: pruneRecordByDate(state.seenNews, MAX_SEEN_ENTRIES),
    seenForumPosts: pruneRecordByDate(state.seenForumPosts, MAX_SEEN_ENTRIES),
    recentFingerprints: (state.recentFingerprints || []).slice(
      -MAX_RECENT_FINGERPRINTS
    ),
  };

  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, `${JSON.stringify(cleaned, null, 2)}\n`, 'utf8');
}

export function isNewsItemUnseen(item, state) {
  const existing = state.seenNews[item.newsId];
  if (!existing) return true;

  // For rolling hotfix articles, trigger again when the latest dated section or content hash changes
  if (existing.contentHash !== item.contentHash) {
    return true;
  }
  if (item.dateLabel && existing.dateLabel && existing.dateLabel !== item.dateLabel) {
    return true;
  }
  return false;
}

export function isForumPostUnseen(item, state) {
  return !state.seenForumPosts[item.postId];
}

/**
 * Checks whether an update duplicates a recently posted update from another source
 * (for example, Blizzard posting the exact same daily hotfixes to both Blizzard News
 * and the official Hotfixes forum thread within minutes of each other).
 */
export function findDuplicateFingerprint(item, state) {
  const now = Date.now();
  for (const fp of state.recentFingerprints || []) {
    if (fp.source === item.source) continue;

    const age = Math.abs(now - new Date(fp.postedAt || 0).getTime());
    if (age > DEDUP_WINDOW_MS) continue;

    if (fp.hash && item.contentHash && fp.hash === item.contentHash) {
      return fp;
    }

    const overlap = computeTokenOverlap(item.tokens, fp.tokens);
    if (overlap >= DEDUP_TOKEN_OVERLAP_THRESHOLD) {
      return fp;
    }
  }
  return null;
}

export function recordItemSeen(item, state, { recordFingerprint = true } = {}) {
  const now = new Date().toISOString();

  if (item.source === 'blizzard-news') {
    state.seenNews[item.newsId] = {
      title: item.title,
      lastUpdated: item.publishedAt,
      dateLabel: item.dateLabel || null,
      contentHash: item.contentHash,
      seenAt: now,
    };
  } else if (item.source === 'blizzard-forums') {
    state.seenForumPosts[item.postId] = {
      topicId: item.topicId,
      title: item.title,
      publishedAt: item.publishedAt,
      contentHash: item.contentHash || null,
      skippedChatter: Boolean(item.skippedChatter),
      seenAt: now,
    };
  }

  if (recordFingerprint && item.contentHash) {
    state.recentFingerprints.push({
      source: item.source,
      title: item.title,
      dateLabel: item.dateLabel || null,
      hash: item.contentHash,
      tokens: item.tokens || [],
      postedAt: item.publishedAt || now,
    });
  }
}
