import fs from 'node:fs/promises';
import path from 'node:path';
import { MAX_SEEN_ENTRIES, STATE_FILE } from './config.js';

export function createEmptyState() {
  return {
    version: 2,
    initialized: false,
    lastRunAt: null,
    seenForumPosts: {},
  };
}

export async function loadState(filePath = STATE_FILE) {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    return {
      ...createEmptyState(),
      ...parsed,
      seenForumPosts: parsed.seenForumPosts || {},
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
    version: 2,
    initialized: Boolean(state.initialized),
    lastRunAt: new Date().toISOString(),
    seenForumPosts: pruneRecordByDate(state.seenForumPosts, MAX_SEEN_ENTRIES),
  };

  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, `${JSON.stringify(cleaned, null, 2)}\n`, 'utf8');
}

export function isForumPostUnseen(item, state) {
  return !state.seenForumPosts[item.postId];
}

export function recordForumPostSeen(item, state) {
  const now = new Date().toISOString();
  state.seenForumPosts[item.postId] = {
    topicId: item.topicId,
    title: item.title,
    publishedAt: item.publishedAt,
    contentHash: item.contentHash || null,
    skippedChatter: Boolean(item.skippedChatter),
    seenAt: now,
  };
}
