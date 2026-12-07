import {
  ALLOWED_STAFF_GROUPS,
  BLIZZARD_BLUE_TRACKER_URL,
  BLIZZARD_FORUMS_BASE_URL,
  EXCLUDED_NEWS_REGEX,
  FETCH_TIMEOUT_MS,
  PATCH_KEYWORDS_REGEX,
  USER_AGENT,
  WOW_FOREVER_FORUM_CATEGORY_IDS,
  WOW_FOREVER_REGEX,
} from './config.js';
import {
  computeContentHash,
  extractSignificantTokens,
  extractStructuredHighlights,
  stripHtml,
} from './html.js';

export function isCandidateBluePost(post) {
  if (!post?.id || !post?.topic_title) return false;

  // Must be from real Blizzard staff (excludes automated Blizzard News api_users mirrors)
  if (!ALLOWED_STAFF_GROUPS.has(post.primary_group_name)) {
    return false;
  }

  // Must be in a WoW: Forever category OR explicitly name WoW: Forever in the title
  const inForeverCategory = WOW_FOREVER_FORUM_CATEGORY_IDS.has(post.category_id);
  const titleMentionsForever = WOW_FOREVER_REGEX.test(post.topic_title);
  if (!inForeverCategory && !titleMentionsForever) {
    return false;
  }

  // Exclude billing, account, subscription, and marketing topics
  if (EXCLUDED_NEWS_REGEX.test(post.topic_title)) {
    return false;
  }

  // Must be about patch notes, hotfixes, class tuning, development notes, or balance changes
  return PATCH_KEYWORDS_REGEX.test(post.topic_title);
}

const DATE_LINE_REGEX =
  /\b(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2}(?:,\s*\d{4})?\b/i;

export function isSubstantiveBluePost(postDetail) {
  if (!postDetail?.cooked) return false;

  // Always allow original topic posts (e.g. "Class Tuning Incoming – December 4, 7")
  if (postDetail.post_number === 1) {
    return true;
  }

  // Skip direct replies to community members (e.g. "Fixed the typo there.")
  if (postDetail.reply_to_post_number !== null && postDetail.reply_to_post_number !== undefined) {
    return false;
  }

  const cookedNoQuotes = postDetail.cooked.replace(
    /<aside[^>]*class="[^"]*\bquote\b[^"]*"[^>]*>[\s\S]*?<\/aside>/gi,
    ''
  );
  const plain = stripHtml(cookedNoQuotes);

  // Must contain structured list items, a dated hotfix block, or substantive standalone notes
  const hasBulletList = /<li\b/i.test(cookedNoQuotes);
  const hasDateHeader = DATE_LINE_REGEX.test(plain.slice(0, 120));

  return hasBulletList || (hasDateHeader && plain.length >= 120) || plain.length >= 300;
}

async function fetchJson(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} fetching ${url}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function buildPostUrl(relativeUrl) {
  if (!relativeUrl) return BLIZZARD_FORUMS_BASE_URL;
  if (relativeUrl.startsWith('http')) return relativeUrl;
  const clean = relativeUrl.startsWith('/en/wow/')
    ? relativeUrl.slice('/en/wow'.length)
    : relativeUrl;
  return `${BLIZZARD_FORUMS_BASE_URL}${clean.startsWith('/') ? '' : '/'}${clean}`;
}

export async function fetchBlizzardForumUpdates(knownPostIds = new Set()) {
  const tracker = await fetchJson(BLIZZARD_BLUE_TRACKER_URL);
  const candidates = (tracker?.posts || []).filter(isCandidateBluePost);

  const updates = [];

  for (const post of candidates) {
    const postId = String(post.id);
    // Avoid extra HTTP calls for posts already recorded in state.json
    if (knownPostIds.has(postId)) {
      continue;
    }

    let detail;
    try {
      detail = await fetchJson(`${BLIZZARD_FORUMS_BASE_URL}/posts/${postId}.json`);
    } catch (err) {
      console.warn(`[BlizzardForums] Failed to fetch post ${postId}: ${err.message}`);
      continue;
    }

    if (!isSubstantiveBluePost(detail)) {
      // Return a skipped marker so we can still mark chatter replies as seen and avoid re-fetching
      updates.push({
        source: 'blizzard-forums',
        skippedChatter: true,
        postId,
        topicId: String(post.topic_id),
        title: post.topic_title,
        publishedAt: post.created_at,
      });
      continue;
    }

    const parsed = extractStructuredHighlights(detail.cooked);
    const firstDateMatch = parsed.plainText.slice(0, 120).match(DATE_LINE_REGEX);
    const dateLabel = firstDateMatch ? firstDateMatch[0] : null;

    const fingerprintSource = parsed.plainText || post.topic_title;
    const contentHash = computeContentHash(fingerprintSource);
    const tokens = extractSignificantTokens(fingerprintSource);

    const authorName = detail.name || detail.username || post.username || 'Blizzard';
    const authorRole = detail.user_title || post.user_title || 'Blue Post';

    let displayTitle = post.topic_title.trim();
    if (
      post.post_number > 1 &&
      dateLabel &&
      !displayTitle.toLowerCase().includes(dateLabel.toLowerCase())
    ) {
      displayTitle = `${displayTitle} — ${dateLabel}`;
    }

    updates.push({
      source: 'blizzard-forums',
      sourceLabel: `Blizzard Blue Post • ${authorName} (${authorRole})`,
      uniqueKey: `forum:${postId}`,
      postId,
      topicId: String(post.topic_id),
      postNumber: post.post_number,
      title: displayTitle,
      url: buildPostUrl(post.url),
      publishedAt: post.created_at || detail.created_at || new Date().toISOString(),
      dateLabel,
      author: authorName,
      thumbnailUrl: null,
      intro: parsed.intro,
      categories: parsed.categories,
      highlights: parsed.highlights,
      totalChanges: parsed.totalChanges,
      contentHash,
      tokens,
    });
  }

  return updates;
}
