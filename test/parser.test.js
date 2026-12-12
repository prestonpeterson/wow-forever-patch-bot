import test from 'node:test';
import assert from 'node:assert/strict';

import {
  extractStructuredHighlights,
} from '../src/html.js';
import { isCandidateBluePost, isSubstantiveBluePost } from '../src/blizzardForums.js';
import {
  createEmptyState,
  isForumPostUnseen,
  recordForumPostSeen,
} from '../src/state.js';
import { buildDiscordPayload } from '../src/discord.js';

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
  assert.match(result.highlights[0], /\*\*Druid:\*\*/);
  assert.match(result.highlights[1], /\*\*Hunter:\*\*/);
  assert.match(result.highlights[2], /\*\*Dungeons — Blackmaw Hold:\*\*/);
  assert.deepEqual(result.categories, ['Classes (Druid, Hunter)', 'Dungeons']);
});

test('Blizzard Forums filters accept hotfixes, tuning, and gameplay adjustment Blue Posts', () => {
  const accepted = [
    {
      id: 31181612,
      category_id: 347,
      primary_group_name: 'community-manager',
      topic_title: 'Class Tuning Incoming – December 4, 7',
    },
    {
      id: 31290968,
      category_id: 347,
      primary_group_name: 'community-manager',
      topic_title: 'Adjustments to Consumables are Now Live - December 11',
    },
    {
      id: 31276332,
      category_id: 347,
      primary_group_name: 'community-manager',
      topic_title: 'WoW Forever Raid Adjustments – December 10',
    },
    {
      id: 31279005,
      category_id: 352,
      primary_group_name: 'community-manager',
      topic_title: 'WoW: Forever Hotfixes - December 10, 2026',
    },
  ];

  for (const post of accepted) {
    assert.equal(
      isCandidateBluePost(post),
      true,
      `Expected to accept "${post.topic_title}"`
    );
  }
});

test('Blizzard Forums filters reject podcasts, support threads, non-Forever, mirrors, and chatter', () => {
  const rejected = [
    {
      id: 31224232,
      category_id: 171,
      primary_group_name: 'api_users',
      topic_title: 'WoW: Forever Hotfixes - December 4, 2026',
    },
    {
      id: 31272255,
      category_id: 347,
      primary_group_name: 'community-manager',
      topic_title: 'The WoW Forever Podcast: Episode 10 - Game Design and Development Philosophy',
    },
    {
      id: 31190077,
      category_id: 347,
      primary_group_name: 'community-manager',
      topic_title: 'Subscription Purchase Issue - December 4',
    },
    {
      id: 31255691,
      category_id: 352,
      primary_group_name: 'community-manager',
      topic_title: 'Character Gone',
    },
    {
      id: 31260000,
      category_id: 171,
      primary_group_name: 'community-manager',
      topic_title: 'World of Warcraft: Midnight Hotfixes - December 9',
    },
  ];

  for (const post of rejected) {
    assert.equal(
      isCandidateBluePost(post),
      false,
      `Expected to reject "${post.topic_title}"`
    );
  }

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
      post_number: 23,
      reply_to_post_number: null,
      cooked: '<p><strong>December 10, 2026</strong></p><ul><li>Explosive Trap fixed.</li></ul>',
    }),
    true
  );
});

test('state tracks seen forum post IDs cleanly', () => {
  const state = createEmptyState();
  const post = {
    postId: '31290968',
    topicId: '2447585',
    title: 'Adjustments to Consumables are Now Live - December 11',
    publishedAt: '2026-12-11T22:06:43.435Z',
    contentHash: 'abc123',
  };

  assert.equal(isForumPostUnseen(post, state), true);
  recordForumPostSeen(post, state);
  assert.equal(isForumPostUnseen(post, state), false);
});

test('buildDiscordPayload creates valid Discord embed for Blue Post', () => {
  const payload = buildDiscordPayload(
    {
      source: 'blizzard-forums',
      sourceLabel: 'Blizzard Blue Post • Kaivax (Community Manager)',
      title: 'Adjustments to Consumables are Now Live - December 11',
      url: 'https://us.forums.blizzard.com/en/wow/t/adjustments-to-consumables-are-now-live-december-11/2447585/1',
      publishedAt: '2026-12-11T22:06:43.435Z',
      intro: 'We have deployed adjustments to raid consumables.',
      categories: ['Alchemy', 'Herbalism'],
      highlights: ['**Alchemy:** Flask crafting costs reduced.'],
      totalChanges: 5,
    },
    { mention: '<@&999>' }
  );

  assert.equal(payload.content, '<@&999>');
  assert.equal(payload.embeds.length, 1);
  assert.equal(payload.embeds[0].color, 0x00aeff);
  assert.match(payload.embeds[0].description, /Top Highlights/);
  assert.match(payload.embeds[0].description, /and 4 more changes/);
  assert.match(payload.embeds[0].description, /Read the full notes/);
  assert.equal(payload.embeds[0].fields[0].name, 'Areas Updated');
});
