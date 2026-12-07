import crypto from 'node:crypto';
import { MAX_HIGHLIGHT_BULLETS, MAX_HIGHLIGHT_CHARS } from './config.js';

const NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  hellip: '…',
  bull: '•',
  middot: '·',
  trade: '™',
  reg: '®',
  copy: '©',
};

export function decodeHtmlEntities(input) {
  if (!input) return '';
  return input.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (match, entity) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const code = Number.parseInt(entity.slice(2), 16);
      return Number.isNaN(code) ? match : String.fromCodePoint(code);
    }
    if (entity.startsWith('#')) {
      const code = Number.parseInt(entity.slice(1), 10);
      return Number.isNaN(code) ? match : String.fromCodePoint(code);
    }
    return NAMED_ENTITIES[entity.toLowerCase()] ?? match;
  });
}

export function stripHtml(html) {
  if (!html) return '';
  return decodeHtmlEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(?:p|div|li|h[1-6]|tr)>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function cleanInlineText(html) {
  if (!html) return '';
  return decodeHtmlEntities(
    html
      .replace(/<a[^>]*class="anchor"[^>]*>[\s\S]*?<\/a>/gi, '')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Extracts the rendered blog HTML body from a Blizzard News Next.js article page.
 * Supports both Next.js RSC flight payloads (`self.__next_f.push`) and SSR `<section class="blog">`.
 */
export function extractBlizzardArticleHtml(pageHtml) {
  if (!pageHtml) return '';

  // 1. Parse Next.js App Router RSC payload chunks
  const chunkRegex = /self\.__next_f\.push\(\[1,"((?:\\.|[^"\\])*)"\]\)/g;
  const decodedChunks = [];
  let match;
  while ((match = chunkRegex.exec(pageHtml)) !== null) {
    try {
      decodedChunks.push(JSON.parse(`"${match[1]}"`));
    } catch {
      // Ignore malformed chunks
    }
  }

  if (decodedChunks.length > 0) {
    const stream = decodedChunks.join('');
    // Find reference like: "className":"blog",..."dangerouslySetInnerHTML":{"__html":"$35"}
    const blogRefMatch = stream.match(
      /"className":"blog"[\s\S]{0,200}?"dangerouslySetInnerHTML":\{"__html":"\$([0-9a-zA-Z]+)"\}/
    );
    if (blogRefMatch) {
      const refId = blogRefMatch[1];
      const headerRegex = new RegExp(`(?:^|\\n)${refId}:T([0-9a-fA-F]+),`);
      const headerMatch = headerRegex.exec(stream);
      if (headerMatch) {
        const expectedBytes = Number.parseInt(headerMatch[1], 16);
        const startIdx = headerMatch.index + headerMatch[0].length;
        const remainderBuf = Buffer.from(stream.slice(startIdx), 'utf8');
        if (expectedBytes > 0 && remainderBuf.length >= expectedBytes) {
          return remainderBuf.subarray(0, expectedBytes).toString('utf8').trim();
        }
        return stream.slice(startIdx).trim();
      }
    }

    // Fallback: look for the largest HTML-bearing T-chunk containing <p> and <li>
    const tChunkRegex = /(?:^|\n)[0-9a-zA-Z]+:T([0-9a-fA-F]+),/g;
    let bestHtml = '';
    while ((match = tChunkRegex.exec(stream)) !== null) {
      const len = Number.parseInt(match[1], 16);
      const start = match.index + match[0].length;
      const buf = Buffer.from(stream.slice(start), 'utf8');
      const candidate =
        len > 0 && buf.length >= len
          ? buf.subarray(0, len).toString('utf8')
          : '';
      if (
        candidate.includes('<p>') &&
        (candidate.includes('<li>') || candidate.includes('<h2')) &&
        candidate.length > bestHtml.length
      ) {
        bestHtml = candidate;
      }
    }
    if (bestHtml) return bestHtml.trim();
  }

  // 2. Fallback to direct SSR <section class="blog">...</section>
  const sectionMatch = pageHtml.match(
    /<section[^>]*class="[^"]*\bblog\b[^"]*"[^>]*>([\s\S]*?)<\/section>/i
  );
  if (sectionMatch) {
    return sectionMatch[1].trim();
  }

  return '';
}

const MONTH_PATTERN =
  '(?:January|February|March|April|May|June|July|August|September|October|November|December)';
const DATE_HEADING_REGEX = new RegExp(
  `<p[^>]*>\\s*(?:<strong[^>]*>\\s*)?(?:<span[^>]*>\\s*)?(${MONTH_PATTERN}\\s+\\d{1,2},\\s+\\d{4})(?:\\s*<\\/span>)?(?:\\s*<\\/strong>)?\\s*<\\/p>`,
  'gi'
);

/**
 * Rolling hotfix posts contain multiple dated blocks (newest at the top).
 * This isolates the newest dated block so we summarize only the latest update.
 */
export function splitLatestDatedSection(articleHtml) {
  if (!articleHtml) {
    return { dateLabel: null, html: '', isRolling: false };
  }

  const matches = [...articleHtml.matchAll(DATE_HEADING_REGEX)];
  if (matches.length === 0) {
    return { dateLabel: null, html: articleHtml, isRolling: false };
  }

  const first = matches[0];
  const dateLabel = first[1].trim();
  const start = first.index;
  const end = matches.length > 1 ? matches[1].index : articleHtml.length;

  let sectionHtml = articleHtml.slice(start, end);
  sectionHtml = sectionHtml.replace(/<hr\s*\/?>\s*$/i, '').trim();

  return {
    dateLabel,
    html: sectionHtml,
    isRolling: matches.length > 1,
  };
}

const BOILERPLATE_INTRO_REGEX =
  /^(?:here you will find a list of hotfixes|this list will be updated as additional hotfixes|hotfixes are updates we make on our end)/i;

/**
 * Parses nested HTML <ul> lists into flat bullet entries with optional subheading labels.
 */
function parseListItems(ulInnerHtml, parentSubheading = null) {
  const results = [];
  let idx = 0;

  while (idx < ulInnerHtml.length) {
    const liOpen = ulInnerHtml.indexOf('<li', idx);
    if (liOpen === -1) break;
    const liTagEnd = ulInnerHtml.indexOf('>', liOpen);
    if (liTagEnd === -1) break;

    // Walk nested <li> tags to find matching </li>
    let depth = 1;
    let cursor = liTagEnd + 1;
    while (depth > 0 && cursor < ulInnerHtml.length) {
      const nextOpen = ulInnerHtml.indexOf('<li', cursor);
      const nextClose = ulInnerHtml.indexOf('</li>', cursor);
      if (nextClose === -1) {
        cursor = ulInnerHtml.length;
        break;
      }
      if (nextOpen !== -1 && nextOpen < nextClose) {
        depth += 1;
        cursor = nextOpen + 3;
      } else {
        depth -= 1;
        cursor = nextClose + 5;
      }
    }

    const liContent = ulInnerHtml.slice(liTagEnd + 1, cursor - 5);
    idx = cursor;

    const nestedUlStart = liContent.search(/<ul\b/i);
    if (nestedUlStart !== -1) {
      const leadHtml = liContent.slice(0, nestedUlStart);
      const leadText = cleanInlineText(leadHtml);
      const nestedUlTagEnd = liContent.indexOf('>', nestedUlStart);
      const nestedUlClose = liContent.lastIndexOf('</ul>');
      const nestedInner =
        nestedUlTagEnd !== -1 && nestedUlClose > nestedUlTagEnd
          ? liContent.slice(nestedUlTagEnd + 1, nestedUlClose)
          : '';

      const isSubheading =
        leadText.length > 0 &&
        leadText.length <= 45 &&
        !/[.!?]$/.test(leadText) &&
        /<strong\b/i.test(leadHtml);

      if (isSubheading) {
        const nextSub = parentSubheading
          ? `${parentSubheading} (${leadText})`
          : leadText;
        results.push(...parseListItems(nestedInner, nextSub));
      } else {
        if (leadText && !/^developers?['’]?\s*notes?:/i.test(leadText)) {
          results.push({ subheading: parentSubheading, text: leadText });
        }
        // Check if nested items are non-dev-note real bullets
        const childBullets = parseListItems(nestedInner, parentSubheading);
        for (const child of childBullets) {
          if (!/^developers?['’]?\s*notes?:/i.test(child.text)) {
            results.push(child);
          }
        }
      }
    } else {
      const text = cleanInlineText(liContent);
      if (text && !/^developers?['’]?\s*notes?:/i.test(text)) {
        results.push({ subheading: parentSubheading, text });
      }
    }
  }

  return results;
}

/**
 * Extracts clean top-level categories, a short intro summary, and balanced top highlights
 * suitable for a concise Discord embed.
 */
export function extractStructuredHighlights(rawHtml, options = {}) {
  const maxBullets = options.maxBullets ?? MAX_HIGHLIGHT_BULLETS;
  const maxChars = options.maxChars ?? MAX_HIGHLIGHT_CHARS;

  if (!rawHtml) {
    return {
      intro: '',
      categories: [],
      highlights: [],
      totalChanges: 0,
      plainText: '',
    };
  }

  // Strip forum quotes and anchor links
  const cleanedHtml = rawHtml
    .replace(/<aside[^>]*class="[^"]*\bquote\b[^"]*"[^>]*>[\s\S]*?<\/aside>/gi, '')
    .replace(/<a[^>]*class="anchor"[^>]*>[\s\S]*?<\/a>/gi, '');

  const plainText = stripHtml(cleanedHtml);

  // Extract top-level blocks in order: <h2/h3/h4>, <p>, and top-level <ul>
  const blocks = [];
  let pos = 0;

  while (pos < cleanedHtml.length) {
    const rest = cleanedHtml.slice(pos);
    const nextTagMatch = rest.match(/<(h[1-4]|p|ul)\b[^>]*>/i);
    if (!nextTagMatch) break;

    const tag = nextTagMatch[1].toLowerCase();
    const openStart = pos + nextTagMatch.index;
    const openEnd = openStart + nextTagMatch[0].length;

    if (tag === 'ul') {
      let depth = 1;
      let cursor = openEnd;
      while (depth > 0 && cursor < cleanedHtml.length) {
        const nextOpen = cleanedHtml.indexOf('<ul', cursor);
        const nextClose = cleanedHtml.indexOf('</ul>', cursor);
        if (nextClose === -1) {
          cursor = cleanedHtml.length;
          break;
        }
        if (nextOpen !== -1 && nextOpen < nextClose) {
          depth += 1;
          cursor = nextOpen + 3;
        } else {
          depth -= 1;
          cursor = nextClose + 5;
        }
      }
      blocks.push({
        type: 'ul',
        html: cleanedHtml.slice(openEnd, Math.max(openEnd, cursor - 5)),
      });
      pos = cursor;
    } else {
      const closeTag = `</${tag}>`;
      const closeIdx = cleanedHtml.indexOf(closeTag, openEnd);
      const end = closeIdx === -1 ? cleanedHtml.length : closeIdx + closeTag.length;
      const inner = cleanedHtml.slice(
        openEnd,
        closeIdx === -1 ? cleanedHtml.length : closeIdx
      );
      blocks.push({ type: tag, html: inner });
      pos = end;
    }
  }

  let currentCategory = 'Highlights';
  const sections = [];
  const introParagraphs = [];
  const dateOnlyRegex = new RegExp(`^${MONTH_PATTERN}\\s+\\d{1,2},\\s+\\d{4}$`, 'i');

  for (const block of blocks) {
    if (block.type === 'ul') {
      const items = parseListItems(block.html);
      if (items.length > 0) {
        let section = sections.find((s) => s.category === currentCategory);
        if (!section) {
          section = { category: currentCategory, items: [] };
          sections.push(section);
        }
        section.items.push(...items);
      }
      continue;
    }

    const text = cleanInlineText(block.html);
    if (!text || dateOnlyRegex.test(text) || /^hotfixes$/i.test(text)) {
      continue;
    }

    const isHeading =
      block.type.startsWith('h') ||
      (block.type === 'p' &&
        text.length <= 50 &&
        !/[.!?]$/.test(text) &&
        /^<strong\b/i.test(block.html.trim()));

    if (isHeading) {
      currentCategory = text.replace(/:$/, '').trim();
    } else if (sections.length === 0 && !BOILERPLATE_INTRO_REGEX.test(text)) {
      introParagraphs.push(text);
    }
  }

  // Build unique list of section/subheading labels for a crisp "Areas updated" overview
  const categories = [];
  for (const section of sections) {
    const subs = [
      ...new Set(section.items.map((i) => i.subheading).filter(Boolean)),
    ];
    if (subs.length > 0 && section.category.toLowerCase() === 'classes') {
      categories.push(`Classes (${subs.map((s) => s.split(' (')[0]).filter((v, i, a) => a.indexOf(v) === i).join(', ')})`);
    } else if (section.category !== 'Highlights') {
      categories.push(section.category);
    }
  }

  // Group items by (category + subheading) and pick round-robin so every class/area gets representation!
  const groups = [];
  const groupMap = new Map();
  let totalChanges = 0;

  for (const section of sections) {
    for (const item of section.items) {
      totalChanges += 1;
      const label =
        item.subheading && section.category !== 'Highlights'
          ? section.category.toLowerCase() === 'classes'
            ? item.subheading
            : `${section.category} — ${item.subheading}`
          : item.subheading || (section.category !== 'Highlights' ? section.category : '');
      const key = label || 'General';
      if (!groupMap.has(key)) {
        const group = { label, items: [] };
        groupMap.set(key, group);
        groups.push(group);
      }
      groupMap.get(key).items.push(item.text);
    }
  }

  const highlights = [];
  let charCount = 0;
  let round = 0;
  let addedInRound = true;

  while (highlights.length < maxBullets && addedInRound) {
    addedInRound = false;
    for (const group of groups) {
      if (highlights.length >= maxBullets) break;
      if (round < group.items.length) {
        const rawBullet = truncateText(group.items[round], 170);
        const formatted = group.label
          ? `**${group.label}:** ${rawBullet}`
          : rawBullet;
        if (charCount + formatted.length > maxChars && highlights.length > 0) {
          addedInRound = false;
          break;
        }
        highlights.push(formatted);
        charCount += formatted.length + 4;
        addedInRound = true;
      }
    }
    round += 1;
  }

  // Build concise intro text
  let intro = '';
  if (introParagraphs.length > 0) {
    intro = truncateText(introParagraphs[0], 260);
  } else if (highlights.length === 0 && plainText) {
    intro = truncateText(plainText.replace(/\n+/g, ' '), 350);
  }

  return {
    intro,
    categories: [...new Set(categories)],
    highlights,
    totalChanges,
    plainText,
  };
}

export function truncateText(text, maxLen) {
  if (!text || text.length <= maxLen) return text || '';
  const sliced = text.slice(0, maxLen - 1);
  const lastSpace = sliced.lastIndexOf(' ');
  const cut = lastSpace > maxLen * 0.6 ? sliced.slice(0, lastSpace) : sliced;
  return `${cut.trimEnd()}…`;
}

export function normalizeTextForFingerprint(text) {
  return (text || '')
    .toLowerCase()
    .replace(/['’`"]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractSignificantTokens(text) {
  const stopWords = new Set([
    'the', 'and', 'for', 'with', 'that', 'this', 'from', 'now', 'was', 'are',
    'has', 'have', 'been', 'will', 'were', 'when', 'into', 'your', 'they',
    'their', 'fixed', 'issue', 'where', 'players', 'more', 'also', 'than',
    'developers', 'notes', 'hotfixes', 'forever', 'world', 'warcraft', 'wow',
  ]);
  const words = normalizeTextForFingerprint(text).split(' ');
  return [...new Set(words.filter((w) => w.length >= 4 && !stopWords.has(w)))].slice(
    0,
    120
  );
}

export function computeContentHash(text) {
  const normalized = normalizeTextForFingerprint(text);
  return crypto.createHash('sha256').update(normalized).digest('hex').slice(0, 16);
}

export function computeTokenOverlap(tokensA, tokensB) {
  if (!tokensA?.length || !tokensB?.length) return 0;
  const setA = new Set(tokensA);
  const setB = new Set(tokensB);
  let shared = 0;
  for (const t of setA) {
    if (setB.has(t)) shared += 1;
  }
  const unionSize = setA.size + setB.size - shared;
  return unionSize === 0 ? 0 : shared / unionSize;
}
