import { siteKey } from './model.js';

// Counts how often each site was visited in the last 30 days, from the browser's own history, so a site
// you use all the time (YouTube, Gmail) ranks as Frequent from day one. Stored as
// { siteVisits: { at, hosts: { 'youtube.com': 2434, ... } } } and refreshed at most once an hour.

const DAYS = 30;
const REFRESH = 60 * 60 * 1000;
let running;

async function countSites() {
  const start = Date.now() - DAYS * 24 * 60 * 60 * 1000;
  const items = await chrome.history.search({ text: '', startTime: start, maxResults: 100000 });
  const hosts = {};
  // getVisits gives each visit's time, so only the last 30 days count, not all-time totals.
  for (let i = 0; i < items.length; i += 50) {
    await Promise.all(items.slice(i, i + 50).map(async (item) => {
      const host = siteKey(item.url);
      if (!host) return;
      const visits = await chrome.history.getVisits({ url: item.url }).catch(() => []);
      const recent = visits.filter((visit) => visit.visitTime >= start).length;
      if (recent) hosts[host] = (hosts[host] ?? 0) + recent;
    }));
  }
  return hosts;
}

// Returns the stored counts, recounting first when they're over an hour old (or `force`).
export async function refreshSiteVisits(force = false) {
  const { siteVisits } = await chrome.storage.local.get('siteVisits');
  if (!force && siteVisits && Date.now() - siteVisits.at < REFRESH) return siteVisits.hosts;
  running ??= countSites()
    .then(async (hosts) => {
      await chrome.storage.local.set({ siteVisits: { at: Date.now(), hosts } });
      return hosts;
    })
    .catch((error) => {
      console.error('Tab Lantern history', error);
      return siteVisits?.hosts ?? {};
    })
    .finally(() => { running = undefined; });
  return running;
}

export async function storedSiteVisits() {
  const { siteVisits } = await chrome.storage.local.get('siteVisits');
  return siteVisits?.hosts ?? {};
}
