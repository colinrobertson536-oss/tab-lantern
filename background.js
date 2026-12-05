import { addVisit, isStreamingTab, pageKey, rankTabs, visibleTabs, webUrl } from './model.js';
import { setAutoGroup } from './priority-groups.js';
import { storedSiteVisits } from './site-history.js';

const ROOT = chrome.runtime.getURL('');
const REVIEW_BADGE_THRESHOLD = 12;
const TASK_TIMEOUT = 8000;
let pending = Promise.resolve();
let badgeTimer;
// Highlighting activates the first selected tab; that is not a real visit.
let ignoreVisitsUntil = 0;

function withTimeout(promise, ms) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Tab Lantern took too long. Try again.')), ms); }),
  ]).finally(() => clearTimeout(timer));
}

// Storage writes run one at a time so two quick tab switches can't overwrite each other's counts.
function enqueue(work) {
  const task = pending.then(() => withTimeout(Promise.resolve().then(work), TASK_TIMEOUT));
  pending = task.catch((error) => console.error('Tab Lantern', error));
  return task;
}

function scheduleBadge() {
  clearTimeout(badgeTimer);
  badgeTimer = setTimeout(() => {
    enqueue(async () => {
      const tabs = await chrome.tabs.query({ windowType: 'normal' });
      const count = visibleTabs(tabs, ROOT).length;
      const show = count >= REVIEW_BADGE_THRESHOLD;
      await Promise.all([
        chrome.action.setBadgeText({ text: show ? String(count) : '' }),
        chrome.action.setTitle({ title: show ? `${count} open tabs. Which do you still need?` : 'Tab Lantern' }),
      ]);
    });
  }, 120);
}

// A visit is counted when a page becomes the tab you're looking at in a focused window.
async function recordVisit(tab) {
  if (!tab?.active || tab.incognito || tab.url?.startsWith(ROOT)) return;
  if (Date.now() < ignoreVisitsUntil) return;
  const window = await chrome.windows.get(tab.windowId).catch(() => null);
  if (!window?.focused || window.type !== 'normal') return;

  const url = webUrl(tab.url);
  if (!url || isStreamingTab(tab)) {
    await chrome.storage.session.remove('lastVisit');
    return;
  }

  // Pages are stored by SHA-256 hash, never by address.
  const key = await pageKey(url);
  const { lastVisit } = await chrome.storage.session.get('lastVisit');
  if (lastVisit?.tabId === tab.id && lastVisit.key === key) return;

  const { visitStats = {} } = await chrome.storage.local.get('visitStats');
  await chrome.storage.local.set({ visitStats: addVisit(visitStats, key, Date.now()) });
  await chrome.storage.session.set({ lastVisit: { tabId: tab.id, key } });
}

function recordTab(tabId) {
  return enqueue(async () => {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    await recordVisit(tab);
  });
}

chrome.tabs.onActivated.addListener(({ tabId }) => { recordTab(tabId); });
chrome.tabs.onReplaced.addListener((tabId) => { recordTab(tabId); });
chrome.tabs.onCreated.addListener(scheduleBadge);
chrome.tabs.onRemoved.addListener(scheduleBadge);
chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if (!change.url) return;
  scheduleBadge();
  if (tab.active) recordTab(tabId);
});
chrome.windows.onFocusChanged.addListener((windowId) => {
  if (windowId === chrome.windows.WINDOW_ID_NONE) return;
  enqueue(async () => {
    const [tab] = await chrome.tabs.query({ active: true, windowId });
    await recordVisit(tab);
  });
});

async function highlightTabs(windowId) {
  const window = await chrome.windows.get(windowId).catch(() => null);
  if (!window || window.incognito || window.type !== 'normal') throw new Error('Choose a regular browser window.');

  const windowTabs = await chrome.tabs.query({ windowId });
  const { visitStats = {} } = await chrome.storage.local.get('visitStats');
  const indices = (await rankTabs(windowTabs, visitStats, ROOT, undefined, await storedSiteVisits()))
    .filter((tab) => tab.review).map((tab) => tab.index).sort((a, b) => a - b);
  if (!indices.length) return 0;

  ignoreVisitsUntil = Date.now() + 2000;
  await chrome.tabs.highlight({ windowId, tabs: indices });
  return indices.length;
}

async function handleMessage(message) {
  switch (message.type) {
    case 'HIGHLIGHT_TABS':
      if (!Number.isInteger(message.windowId)) throw new Error('Choose a regular browser window.');
      return highlightTabs(message.windowId);
    case 'SET_AUTO_GROUP':
      if (typeof message.on !== 'boolean') throw new Error('That action is unavailable.');
      await setAutoGroup(message.on);
      return message.on;
    case 'RESET_VISITS':
      await chrome.storage.local.remove(['visitStats', 'siteVisits']);
      await chrome.storage.session.remove('lastVisit');
      return true;
    default:
      throw new Error('That action is unavailable.');
  }
}

// Only Tab Lantern's own popup may send commands.
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(ROOT) || typeof message?.type !== 'string') return;
  enqueue(async () => {
    try {
      reply({ ok: true, data: await handleMessage(message) });
    } catch (error) {
      reply({ ok: false, message: error.message || 'Something went wrong. Try again.' });
    }
  });
  return true;
});

function start() {
  scheduleBadge();
  chrome.action.setBadgeBackgroundColor({ color: '#6f5429' }).catch(() => {});
}

chrome.runtime.onStartup.addListener(start);
start();
