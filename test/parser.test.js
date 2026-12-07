import test from 'node:test';
import assert from 'node:assert/strict';

import {
  computeContentHash,
  extractBlizzardArticleHtml,
  extractSignificantTokens,
  extractStructuredHighlights,
  splitLatestDatedSection,
} from '../src/html.js';
import { isWoWForeverPatchNews } from '../src/blizzardNews.js';
import { isCandidateBluePost, isSubstantiveBluePost } from '../src/blizzardForums.js';
import {
  createEmptyState,
  findDuplicateFingerprint,
  isNewsItemUnseen,
  recordItemSeen,
} from '../src/state.js';
import { buildDiscordPayload } from '../src/discord.js';

test('extractBlizzardArticleHtml parses Next.js RSC flight payload', () => {
  const htmlBody =
    '<p><strong><span style="color:#daa520">December 4, 2026</span></strong></p><p><strong>Classes</strong></p><ul><li><strong>Hunter</strong><ul><li>Arcane Shot damage reduced by 30%.</li></ul></li></ul>';
  const byteLenHex = Buffer.byteLength(htmlBody, 'utf8').toString(16);
  const fakePage = `
    <html><body>
      <script>self.__next_f.push([1,"35:T${byteLenHex},"])</script>
      <script>self.__next_f.push([1,${JSON.stringify(htmlBody)}])</script>
      <script>self.__next_f.push([1,"31:[\\"$\\",\\"section\\",null,{\\"className\\":\\"blog\\",\\"dangerouslySetInnerHTML\\":{\\"__html\\":\\"$35\\"}}]\\n"])</script>
    </body></html>
  `;

  const extracted = extractBlizzardArticleHtml(fakePage);
  assert.equal(extracted, htmlBody);
});

test('splitLatestDatedSection isolates only the newest date in a rolling hotfix post', () => {
  const rollingHtml = `
    <p>Here you will find a list of hotfixes that address various issues related to World of Warcraft: Forever.</p>
    <hr />
    <p><strong><span style="color:#daa520">December 4, 2026</span></strong></p>
    <p><strong>Classes</strong></p>
    <ul><li>Hunter Arcane Shot nerfed by 30%.</li></ul>
    <hr />
    <p><strong><span style="color:#daa520">December 3, 2026</span></strong></p>
    <p><strong>Quests</strong></p>
    <ul><li>Old quest fix from yesterday.</li></ul>
  `;

  const section = splitLatestDatedSection(rollingHtml);
  assert.equal(section.dateLabel, 'December 4, 2026');
  assert.equal(section.isRolling, true);
  assert.match(section.html, /Arcane Shot/);
  assert.doesNotMatch(section.html, /Old quest fix/);
});

test('extractStructuredHighlights balances highlights round-robin across classes and categories', () => {
  const html = `
    <p>We are deploying class tuning across multiple specs today.</p>
    <h2><strong>Classes</strong></h2>
    <ul>
      <li><strong>Druid</strong>
        <ul>
          <li>Natural Reaction Dodge bonus increased to 2/4/6/8/10%.</li>
          <li>Thick Hide armor per level increased to 1/2/3.</li>
          <li>Lacerate weapon damage increased to 20%.</li>
        </ul>
      </li>
      <li><strong>Hunter</strong>
        <ul>
          <li><em>Developers’ notes: Reducing PvP burst.</em></li>
          <li>Arcane Shot damage reduced by 30%.</li>
          <li>Volley now has a 30 second cooldown.</li>
        </ul>
      </li>
    </ul>
    <p><strong>Dungeons</strong></p>
    <ul>
      <li><strong>Blackmaw Hold</strong>
        <ul>
          <li>Elder Bloodmane’s Purge can no longer remove player buffs.</li>
        </ul>
      </li>
    </ul>
  `;

  const result = extractStructuredHighlights(html, { maxBullets: 4 });
  assert.equal(result.intro, 'We are deploying class tuning across multiple specs today.');
  assert.equal(result.totalChanges, 6);
  assert.equal(result.highlights.length, 4);
  // First 3 bullets should cover Druid, Hunter, and Blackmaw Hold (round-robin!)
  assert.match(result.highlights[0], /\*\*Druid:\*\*/);
  assert.match(result.highlights[1], /\*\*Hunter:\*\*/);
  assert.match(result.highlights[2], /\*\*Dungeons — Blackmaw Hold:\*\*/);
  assert.deepEqual(result.categories, ['Classes (Druid, Hunter)', 'Dungeons']);
});

test('isWoWForeverPatchNews filters WoW: Forever patch/hotfix posts accurately', () => {
  assert.equal(
    isWoWForeverPatchNews({
      contentType: 'blogs',
      properties: {
        title: 'WoW: Forever Hotfixes - December 4, 2026',
        summary: 'Hotfixes for World of Warcraft: Forever.',
        category: 'News',
      },
    }),
    true
  );

  // Exclude non-patch WoW: Forever marketing/lore
  assert.equal(
    isWoWForeverPatchNews({
      contentType: 'blogs',
      properties: {
        title: 'Watch the WoW: Forever Short Story, “The Road to Eternity”',
        summary: 'Join Wild King Blackthorne for a special reading.',
        category: 'News',
      },
    }),
    false
  );

  // Exclude Retail/Classic hotfixes that are not WoW: Forever
  assert.equal(
    isWoWForeverPatchNews({
      contentType: 'blogs',
      properties: {
        title: 'Hotfixes: December 4, 2026',
        summary: 'Hotfixes for World of Warcraft: Midnight and Classic Era.',
        category: 'News',
      },
    }),
    false
  );
});

test('Blizzard Forums filters accept tuning/hotfix Blue Posts and reject chatter & mirrors', () => {
  assert.equal(
    isCandidateBluePost({
      id: 31181612,
      category_id: 347,
      primary_group_name: 'community-manager',
      topic_title: 'Class Tuning Incoming – December 4, 7',
    }),
    true
  );

  // Reject automated Blizzard News mirrors (api_users)
  assert.equal(
    isCandidateBluePost({
      id: 31224232,
      category_id: 171,
      primary_group_name: 'api_users',
      topic_title: 'WoW: Forever Hotfixes - December 4, 2026',
    }),
    false
  );

  // Reject billing/subscription issues in WoW: Forever category
  assert.equal(
    isCandidateBluePost({
      id: 31190077,
      category_id: 347,
      primary_group_name: 'community-manager',
      topic_title: 'Subscription Purchase Issue - December 4',
    }),
    false
  );

  // Reject short CM banter reply quoting a player
  assert.equal(
    isSubstantiveBluePost({
      post_number: 537,
      reply_to_post_number: 274,
      cooked: '<aside class="quote"><blockquote>we is cookin</blockquote></aside><p>Fixed the typo there.</p>',
    }),
    false
  );

  // Accept daily hotfix reply in rolling hotfixes thread
  assert.equal(
    isSubstantiveBluePost({
      post_number: 19,
      reply_to_post_number: null,
      cooked: '<p><strong>December 4, 2026</strong></p><ul><li>Arcane Shot damage reduced by 30%.</li></ul>',
    }),
    true
  );
});

test('cross-source deduplication catches identical News + Forum hotfixes', () => {
  const state = createEmptyState();
  const sharedText =
    'December 4 2026 Classes Hunter Strider Kick now shares a cooldown with Aimed Shot and Multi-Shot. Arcane Shot damage reduced by 30%. Blackmaw Hold Elder Bloodmane Purge spell can no longer remove player buffs.';

  const newsItem = {
    source: 'blizzard-news',
    newsId: '24315281',
    title: 'WoW: Forever Hotfixes - December 4, 2026',
    publishedAt: new Date().toISOString(),
    dateLabel: 'December 4, 2026',
    contentHash: computeContentHash(sharedText),
    tokens: extractSignificantTokens(sharedText),
  };

  assert.equal(isNewsItemUnseen(newsItem, state), true);
  recordItemSeen(newsItem, state, { recordFingerprint: true });
  assert.equal(isNewsItemUnseen(newsItem, state), false);

  const forumMirror = {
    source: 'blizzard-forums',
    postId: '31190252',
    topicId: '2403040',
    title: 'WoW: Forever Hotfixes - December 4, 2026',
    publishedAt: new Date().toISOString(),
    dateLabel: 'December 4, 2026',
    contentHash: computeContentHash(`${sharedText} Extra punctuation!`),
    tokens: extractSignificantTokens(`${sharedText} Reginald Windsor immune to Sap.`),
  };

  const dup = findDuplicateFingerprint(forumMirror, state);
  assert.ok(dup, 'Expected forum hotfix mirror to be detected as duplicate of Blizzard News');
  assert.equal(dup.source, 'blizzard-news');

  // A much larger multi-class tuning post containing the Hunter subset should NOT be deduplicated
  const broadTuningPost = {
    source: 'blizzard-forums',
    postId: '31181612',
    topicId: '2438971',
    title: 'Class Tuning Incoming – December 4, 7',
    publishedAt: new Date().toISOString(),
    dateLabel: null,
    contentHash: computeContentHash('broad-tuning'),
    tokens: extractSignificantTokens(
      `${sharedText} Druid Natural Reaction Dodge Thick Hide Lacerate Maul Primal Bite Paladin Righteous Fury Holy Shock Oath of Light Priest Shadow Weaving Mind Flay Rogue Eviscerate Deadly Poison Instant Poison Garrote Rupture Mutilate Aggression Hemorrhage Shaman Call of Thunder Lightning Mastery Maelstrom Weapon`
    ),
  };
  assert.equal(findDuplicateFingerprint(broadTuningPost, state), null);
});

test('buildDiscordPayload creates valid Discord embed with highlights and link', () => {
  const payload = buildDiscordPayload(
    {
      source: 'blizzard-news',
      sourceLabel: 'Blizzard News',
      title: 'WoW: Forever Hotfixes - December 4, 2026',
      url: 'https://news.blizzard.com/en-us/article/24315281/wow-forever-hotfixes-december-4-2026',
      publishedAt: '2026-12-05T02:12:20Z',
      intro: 'Latest hotfixes for World of Warcraft: Forever.',
      categories: ['Classes (Hunter)', 'Dungeons', 'Quests'],
      highlights: ['**Hunter:** Arcane Shot damage reduced by 30%.'],
      totalChanges: 9,
      thumbnailUrl: 'https://bnetcmsus-a.akamaihd.net/cms/example.png',
    },
    { mention: '<@&999>' }
  );

  assert.equal(payload.content, '<@&999>');
  assert.equal(payload.embeds.length, 1);
  assert.match(payload.embeds[0].description, /Top Highlights/);
  assert.match(payload.embeds[0].description, /and 8 more changes/);
  assert.match(payload.embeds[0].description, /Read the full notes/);
  assert.equal(payload.embeds[0].fields[0].name, 'Areas Updated');
});
