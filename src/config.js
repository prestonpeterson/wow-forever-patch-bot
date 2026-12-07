import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '..');
export const STATE_FILE = path.join(ROOT_DIR, 'data', 'state.json');

export const USER_AGENT =
  'WoWForeverPatchTracker/1.0 (+https://github.com/wow-forever-patch-bot)';

export const BLIZZARD_NEWS_API_URL =
  'https://news.blizzard.com/en-us/api/news/world-of-warcraft';

export const BLIZZARD_FORUMS_BASE_URL = 'https://us.forums.blizzard.com/en/wow';
export const BLIZZARD_BLUE_TRACKER_URL =
  `${BLIZZARD_FORUMS_BASE_URL}/groups/blizzard-tracker/posts.json`;

// Official WoW: Forever forum categories on us.forums.blizzard.com/en/wow
export const WOW_FOREVER_FORUM_CATEGORY_IDS = new Set([
  346, // WoW: Forever (parent)
  347, // World of Warcraft: Forever General Discussion
  348, // WoW: Forever Community Connections
  349, // WoW: Forever Beta Discussion
  352, // WoW Forever Bug Report (hosts official rolling Hotfixes thread)
]);

// Forum primary groups that represent real Blizzard staff (exclude api_users news mirrors)
export const ALLOWED_STAFF_GROUPS = new Set([
  'community-manager',
  'wow-developer',
  'forum-developer',
  'blizzard-tracker',
]);

export const WOW_FOREVER_REGEX =
  /\b(?:world\s+of\s+warcraft\s*:\s*forever|wow\s*:?\s*forever)\b/i;

export const PATCH_KEYWORDS_REGEX =
  /\b(?:hotfix(?:es)?|patch\s*notes?|content\s*update\s*notes?|update\s*notes?|development\s*notes?|release\s*notes?|class\s*tuning|tuning|balance\s*(?:changes?|updates?|adjustments?)|changelog|ptr\s*(?:notes?|update|build)|bug\s*fix(?:es)?|class\s*changes?)\b/i;

export const EXCLUDED_NEWS_REGEX =
  /\b(?:short\s*story|podcast|comic|twitch\s*drop|celebration\s*pass|trading\s*post|wow\s*weekly|this\s*week\s*in\s*wow|pre-?purchase|subscription\s*purchase|billing|login\s*issue|realm\s*status|shop|bundle|merch)\b/i;

export const WOW_ICON_URL =
  'https://bnetcmsus-a.akamaihd.net/cms/template_resource/fh/FH6626142316672585258.png';

export const FETCH_TIMEOUT_MS = 15_000;
export const MAX_HIGHLIGHT_BULLETS = 8;
export const MAX_HIGHLIGHT_CHARS = 1400;
export const MAX_RECENT_FINGERPRINTS = 60;
export const MAX_SEEN_ENTRIES = 200;
