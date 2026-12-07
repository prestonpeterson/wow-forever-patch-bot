import {
  BLIZZARD_NEWS_API_URL,
  EXCLUDED_NEWS_REGEX,
  FETCH_TIMEOUT_MS,
  PATCH_KEYWORDS_REGEX,
  USER_AGENT,
  WOW_FOREVER_REGEX,
} from './config.js';
import {
  computeContentHash,
  extractBlizzardArticleHtml,
  extractSignificantTokens,
  extractStructuredHighlights,
  splitLatestDatedSection,
} from './html.js';

function normalizeAssetUrl(url) {
  if (!url) return null;
  if (url.startsWith('//')) return `https:${url}`;
  return url;
}

export function isWoWForeverPatchNews(item) {
  const props = item?.properties;
  if (!props?.title) return false;

  const title = props.title.trim();
  const summary = (props.summary || '').trim();
  const category = (props.category || '').trim();

  // Must clearly be about World of Warcraft: Forever
  if (!WOW_FOREVER_REGEX.test(title)) {
    return false;
  }

  // Exclude lore/marketing/podcast/comic posts
  if (EXCLUDED_NEWS_REGEX.test(title) || EXCLUDED_NEWS_REGEX.test(category)) {
    return false;
  }

  // Match patch notes, hotfixes, tuning, or explicit patchNotes contentType
  if (item.contentType === 'patchNotes') {
    return true;
  }

  return PATCH_KEYWORDS_REGEX.test(title) || PATCH_KEYWORDS_REGEX.test(summary);
}

async function fetchWithTimeout(url, accept = 'application/json') {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': USER_AGENT,
        Accept: accept,
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} fetching ${url}`);
    }
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchBlizzardNewsUpdates() {
  const raw = await fetchWithTimeout(BLIZZARD_NEWS_API_URL, 'application/json');
  const data = JSON.parse(raw);
  const items = data?.feed?.contentItems || [];
  const matched = items.filter(isWoWForeverPatchNews);

  const updates = [];

  for (const item of matched) {
    const props = item.properties;
    const newsId = String(props.newsId || item.contentId);
    const url = props.newsUrl;
    let articleHtml = '';

    try {
      const pageHtml = await fetchWithTimeout(url, 'text/html');
      articleHtml = extractBlizzardArticleHtml(pageHtml);
    } catch (err) {
      console.warn(`[BlizzardNews] Failed to fetch article body for ${newsId}: ${err.message}`);
    }

    const { dateLabel, html: sectionHtml, isRolling } =
      splitLatestDatedSection(articleHtml);
    const parsed = extractStructuredHighlights(sectionHtml || articleHtml);

    const fingerprintSource = parsed.plainText || `${props.title} ${props.summary || ''}`;
    const contentHash = computeContentHash(fingerprintSource);
    const tokens = extractSignificantTokens(fingerprintSource);

    // Format a crisp title (avoid redundant date if already in title)
    let displayTitle = props.title.trim();
    if (isRolling && dateLabel && !displayTitle.toLowerCase().includes(dateLabel.toLowerCase())) {
      displayTitle = `${displayTitle} (${dateLabel})`;
    }

    const rawSummary = (props.summary || '').trim();
    const isBoilerplateSummary = /^here you will find a list of hotfixes/i.test(rawSummary);
    const intro =
      parsed.intro || (parsed.highlights.length > 0 && isBoilerplateSummary ? '' : rawSummary);

    updates.push({
      source: 'blizzard-news',
      sourceLabel: 'Blizzard News',
      uniqueKey: `news:${newsId}`,
      newsId,
      title: displayTitle,
      url,
      publishedAt: props.lastUpdated || new Date().toISOString(),
      dateLabel,
      isRolling,
      author: props.author || 'Blizzard Entertainment',
      thumbnailUrl: normalizeAssetUrl(props.staticAsset?.imageUrl),
      intro,
      categories: parsed.categories,
      highlights: parsed.highlights,
      totalChanges: parsed.totalChanges,
      contentHash,
      tokens,
    });
  }

  return updates;
}
