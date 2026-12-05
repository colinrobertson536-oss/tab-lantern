const DAY = 24 * 60 * 60 * 1000;
const VISIT_DAYS = 7;
const MAX_PAGES = 600;

export const TIERS = Object.freeze({
  frequent: { label: 'Frequent', color: 'green' },
  occasional: { label: 'Some frequency', color: 'yellow' },
  quiet: { label: 'Infrequent', color: 'red' },
  other: { label: 'Browser pages' },
});

// Bars for joining a group, and the lower bar a tab must fall under before it leaves that group.
// The gap keeps tabs from bouncing between groups. A tab gets the higher of its two rankings:
// visits to that exact page in the last 7 days (counted by Tab Lantern), or visits to the whole site
// in the last 30 days (from the browser's history).
const PAGE_BARS = { frequent: 20, keepFrequent: 15, some: 5, keepSome: 3 };
const SITE_BARS = { frequent: 150, keepFrequent: 100, some: 30, keepSome: 20 };
const RANK = { quiet: 0, occasional: 1, frequent: 2 };

function tierFrom(count, current, bars) {
  if (count >= bars.frequent || (current === 'frequent' && count >= bars.keepFrequent)) return 'frequent';
  if (count >= bars.some || ((current === 'occasional' || current === 'frequent') && count >= bars.keepSome)) return 'occasional';
  return 'quiet';
}

// `current` is the priority group the tab is in now, if any.
export function tierFor(pageVisits, current, siteVisits = 0) {
  const page = tierFrom(pageVisits, current, PAGE_BARS);
  const site = tierFrom(siteVisits, current, SITE_BARS);
  return RANK[site] > RANK[page] ? site : page;
}

// The site a URL belongs to, for site-wide counts: its host without "www.".
export function siteKey(value) {
  const url = webUrl(value);
  return url && !isStreamingUrl(value) ? url.hostname.replace(/^www\./, '') : null;
}

const STREAMING_DOMAINS = [
  'netflix.com', 'hulu.com', 'movieprime.site', 'primevideo.com', 'disneyplus.com',
  'max.com', 'hbomax.com', 'peacocktv.com', 'paramountplus.com', 'tv.apple.com',
  'tubitv.com', 'pluto.tv', 'therokuchannel.roku.com', 'crunchyroll.com',
  'mubi.com', 'shudder.com', 'criterionchannel.com', 'plex.tv', 'twitch.tv',
  'espn.com', 'sling.com', 'fubo.tv', 'fubotv.com', 'tv.youtube.com',
];

const AMAZON_HOST = /(?:^|\.)amazon\.(?:com(?:\.(?:au|br|mx|sg|tr|be))?|co\.(?:uk|jp|za)|ca|de|fr|it|es|nl|se|pl|in|ae|sa|eg)$/u;
const AMAZON_VIDEO_PATH = /^\/(?:gp\/video|Amazon-Video|primevideo)(?:\/|$)/iu;

export function isStreamingUrl(value) {
  const url = webUrl(value);
  if (!url) return false;
  const host = url.hostname.replace(/\.$/u, '');
  return STREAMING_DOMAINS.some((domain) => host === domain || host.endsWith('.' + domain))
    || (AMAZON_HOST.test(host) && AMAZON_VIDEO_PATH.test(url.pathname));
}

export function isStreamingTab(tab) {
  return isStreamingUrl(tab?.url) || isStreamingUrl(tab?.pendingUrl);
}

export function webUrl(value) {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    url.username = '';
    url.password = '';
    return url;
  } catch {
    return null;
  }
}

export async function pageKey(url) {
  const data = new TextEncoder().encode(url.href);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function visitDay(now) {
  const date = new Date(now);
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY;
}

function recentVisits(entry, now) {
  if (!entry) return 0;
  const cutoff = visitDay(now) - (VISIT_DAYS - 1);
  return Object.entries(entry.days).reduce((count, [day, visits]) => {
    return Number(day) >= cutoff ? count + visits : count;
  }, 0);
}

export function addVisit(stats, key, now) {
  const day = visitDay(now);
  const cutoff = day - (VISIT_DAYS - 1);
  for (const [page, entry] of Object.entries(stats)) {
    if (visitDay(entry.last) < cutoff) delete stats[page];
  }

  const days = Object.fromEntries(
    Object.entries(stats[key]?.days ?? {}).filter(([visitDay]) => Number(visitDay) >= cutoff),
  );
  days[day] = (days[day] ?? 0) + 1;
  stats[key] = { days, last: now };

  const pages = Object.keys(stats);
  if (pages.length > MAX_PAGES) {
    pages.sort((a, b) => stats[b].last - stats[a].last);
    for (const page of pages.slice(MAX_PAGES)) delete stats[page];
  }
  return stats;
}

export function visibleTabs(tabs, extensionRoot) {
  return tabs.filter((tab) => Number.isInteger(tab.id) && !tab.incognito
    && !isStreamingTab(tab) && !tab.url?.startsWith(extensionRoot) && !tab.pendingUrl?.startsWith(extensionRoot));
}

export async function rankTabs(tabs, stats, extensionRoot, now = Date.now(), siteVisits = {}) {
  const ranked = await Promise.all(visibleTabs(tabs, extensionRoot).map(async (tab) => {
    const url = webUrl(tab.url);
    const entry = url ? stats[await pageKey(url)] : undefined;
    const visits = recentVisits(entry, now);
    const siteCount = url ? siteVisits[siteKey(url.href)] ?? 0 : 0;
    let tier = 'other';
    if (url) tier = tierFor(visits, undefined, siteCount);

    return {
      ...tab,
      title: tab.title || url?.hostname || 'New tab',
      host: url?.hostname.replace(/^www\./, '') || 'Browser page',
      tier,
      visits,
      siteVisits: siteCount,
      review: Boolean(url && tier === 'quiet' && !tab.active && !tab.pinned && !tab.audible),
      web: Boolean(url),
    };
  }));

  return ranked.sort((a, b) => b.visits - a.visits || Number(b.active) - Number(a.active)
    || (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0) || a.index - b.index);
}
