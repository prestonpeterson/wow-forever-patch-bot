import { FETCH_TIMEOUT_MS, USER_AGENT, WOW_ICON_URL } from './config.js';
import { truncateText } from './html.js';

const COLOR_BLIZZARD_NEWS = 0xdaa520; // WoW Gold
const COLOR_BLUE_POST = 0x00aeff; // Blizzard Blue

export function buildDiscordPayload(item, { mention = '' } = {}) {
  const isBluePost = item.source === 'blizzard-forums';
  const color = isBluePost ? COLOR_BLUE_POST : COLOR_BLIZZARD_NEWS;

  const lines = [];

  if (item.intro) {
    lines.push(item.intro);
  }

  if (item.highlights && item.highlights.length > 0) {
    if (lines.length > 0) lines.push('');
    lines.push('**Top Highlights**');
    for (const bullet of item.highlights) {
      lines.push(`• ${bullet}`);
    }

    const remaining = Math.max(0, (item.totalChanges || 0) - item.highlights.length);
    if (remaining > 0) {
      lines.push(
        `*…and ${remaining} more ${remaining === 1 ? 'change' : 'changes'}.*`
      );
    }
  }

  if (lines.length > 0) lines.push('');
  lines.push(`🔗 **[Read the full notes](${item.url})**`);

  const description = truncateText(lines.join('\n'), 3900);

  const fields = [];
  if (item.categories && item.categories.length > 0) {
    fields.push({
      name: 'Areas Updated',
      value: truncateText(item.categories.join(' • '), 1000),
      inline: false,
    });
  }

  const embed = {
    author: {
      name: truncateText(item.sourceLabel || 'Blizzard Entertainment', 256),
    },
    title: truncateText(item.title, 256),
    url: item.url,
    description,
    color,
    fields: fields.length > 0 ? fields : undefined,
    thumbnail: item.thumbnailUrl ? { url: item.thumbnailUrl } : undefined,
    footer: {
      text: isBluePost
        ? 'WoW: Forever • Official Blizzard Forums'
        : 'WoW: Forever • Official Blizzard News',
    },
    timestamp: item.publishedAt || new Date().toISOString(),
  };

  const payload = {
    username: 'WoW: Forever Patch Notes',
    avatar_url: WOW_ICON_URL,
    embeds: [embed],
  };

  if (mention && mention.trim()) {
    payload.content = mention.trim();
  }

  return payload;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function sendDiscordWebhook(webhookUrl, payload, maxAttempts = 3) {
  if (!webhookUrl || !/^https:\/\/(?:discord\.com|discordapp\.com)\/api\/webhooks\//i.test(webhookUrl)) {
    throw new Error(
      'Invalid or missing DISCORD_WEBHOOK_URL. Expected https://discord.com/api/webhooks/...'
    );
  }

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

    try {
      const res = await fetch(webhookUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': USER_AGENT,
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      if (res.ok) {
        return;
      }

      const body = await res.text().catch(() => '');

      if (res.status === 429 && attempt < maxAttempts) {
        let retryMs = 2000;
        try {
          const data = JSON.parse(body);
          if (typeof data.retry_after === 'number') {
            retryMs = Math.ceil(data.retry_after * 1000) + 250;
          }
        } catch {
          // Use default backoff
        }
        console.warn(`[Discord] Rate limited (429). Retrying in ${retryMs}ms...`);
        await sleep(retryMs);
        continue;
      }

      if (res.status >= 500 && attempt < maxAttempts) {
        const backoff = attempt * 1500;
        console.warn(`[Discord] Server error ${res.status}. Retrying in ${backoff}ms...`);
        await sleep(backoff);
        continue;
      }

      throw new Error(`Discord webhook failed with HTTP ${res.status}: ${body.slice(0, 300)}`);
    } finally {
      clearTimeout(timer);
    }
  }
}
