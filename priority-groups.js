import { isStreamingTab, rankTabs, tierFor, TIERS } from './model.js';
import { refreshSiteVisits, storedSiteVisits } from './site-history.js';

// Each window gets up to three tab groups: Frequent (green), Some frequency (yellow) and
// Infrequent (red). Only ungrouped tabs and tabs already in these three groups are moved; groups
// you make yourself are left alone. Turning auto-grouping off ungroups the three groups.

const ROOT = chrome.runtime.getURL('');
const NO_GROUP = chrome.tabGroups.TAB_GROUP_ID_NONE;
const AGE_ALARM = 'priority-group-aging';
const PRIORITIES = Object.entries(TIERS).filter(([, tier]) => tier.color);
let retierPending = false;
let timer;
let queue = Promise.resolve();

function serialize(operation) {
  const result = queue.then(operation);
  queue = result.catch(() => {});
  return result;
}

async function enabled() {
  const { autoGroup = true } = await chrome.storage.local.get('autoGroup');
  return autoGroup;
}

// Tabs opened in the background (Cmd/Ctrl+click) wait next to the tab that opened them until you've
// looked at them; once seen, they're sorted when you switch away.
async function heldTabs() {
  const { unseenTabs = [], placeTabs = [] } = await chrome.storage.session.get(['unseenTabs', 'placeTabs']);
  return { unseen: new Set(unseenTabs), place: new Set(placeTabs) };
}

function saveHeld({ unseen, place }) {
  return chrome.storage.session.set({ unseenTabs: [...unseen], placeTabs: [...place] });
}

// Which priority a group is, by its name and color.
function tierOf(group) {
  if (group.shared) return undefined;
  return PRIORITIES.find(([, style]) => group.title === style.label && group.color === style.color)?.[0];
}

// The group each priority lives in for a window (the oldest, if there are copies), and the
// priority of every one of our groups, so copies can be merged into the surviving group.
function ourGroups(groups) {
  const destinations = {};
  const tierByGroup = new Map();
  for (const group of groups) {
    const tier = tierOf(group);
    if (!tier) continue;
    tierByGroup.set(group.id, tier);
    if (!destinations[tier] || group.id < destinations[tier].id) destinations[tier] = group;
  }
  return { destinations, tierByGroup };
}

async function windowState(windowId) {
  const [groups, tabs] = await Promise.all([
    chrome.tabGroups.query({ windowId }),
    chrome.tabs.query({ windowId, pinned: false }),
  ]);
  return { groups, tabs };
}

// Returns true when the browser rejected a move and it should be tried again.
// `retier` re-checks tabs already in a group against their visits (done hourly). Otherwise only
// ungrouped tabs are placed, so tabs don't shuffle while you browse.
async function organizeWindow(window, retier, held, focusedId, visitStats, siteVisits) {
  const start = await windowState(window.id);
  const ranked = new Map((await rankTabs(start.tabs, visitStats, ROOT, undefined, siteVisits)).map((tab) => [tab.id, tab]));
  const startTier = new Map(start.tabs.map((tab) => [tab.id, ourGroups(start.groups).tierByGroup.get(tab.groupId)]));
  let retry = false;

  for (const [tier, style] of PRIORITIES) {
    // Moving a group's last tab removes the group, so look up each destination from the live state.
    const { groups, tabs } = await windowState(window.id);
    const { destinations, tierByGroup } = ourGroups(groups);
    const destination = destinations[tier];

    const members = tabs.filter((tab) => {
      if (isStreamingTab(tab) || tab.groupId === destination?.id) return false;
      // Groups you made yourself are yours.
      if (tab.groupId !== NO_GROUP && !tierByGroup.has(tab.groupId)) return false;
      // The tab you're on stays put; it's sorted once you switch to another tab.
      if (tab.active && window.id === focusedId) return false;
      if (held.unseen.has(tab.id)) return false;
      const scored = ranked.get(tab.id);
      if (!scored?.web || scored.url !== tab.url) return false;
      const fresh = held.place.has(tab.id);
      const current = fresh ? undefined : startTier.get(tab.id);
      if (current && !retier) return current === tier;
      return tierFor(scored.visits, current, scored.siteVisits) === tier;
    }).sort((a, b) => a.index - b.index);
    if (!members.length) continue;

    try {
      const tabIds = members.map((tab) => tab.id);
      if (destination) {
        await chrome.tabs.group({ groupId: destination.id, tabIds });
      } else {
        const groupId = await chrome.tabs.group({ tabIds, createProperties: { windowId: window.id } });
        await chrome.tabGroups.update(groupId, { title: style.label, color: style.color, collapsed: tier === 'quiet' });
      }
    } catch {
      // Moves are rejected while the user is dragging or closing tabs.
      retry = true;
    }
  }
  return retry;
}

async function organizeAll(retier) {
  if (!await enabled()) return false;
  const windows = (await chrome.windows.getAll({ windowTypes: ['normal'] })).filter((window) => !window.incognito);
  const focused = await chrome.windows.getLastFocused({ windowTypes: ['normal'] }).catch(() => null);
  const [{ visitStats = {} }, siteVisits] = await Promise.all([
    chrome.storage.local.get('visitStats'),
    retier ? refreshSiteVisits() : storedSiteVisits(),
  ]);
  const held = await heldTabs();
  let retry = false;
  for (const window of windows) {
    if (await organizeWindow(window, retier, held, focused?.id, visitStats, siteVisits)) retry = true;
  }

  // Tabs that were waiting to be placed are done once they're no longer the tab you're on.
  const open = new Map((await chrome.tabs.query({})).map((tab) => [tab.id, tab]));
  for (const id of held.place) {
    const tab = open.get(id);
    if (!tab || !(tab.active && tab.windowId === focused?.id)) held.place.delete(id);
  }
  for (const id of held.unseen) if (!open.has(id)) held.unseen.delete(id);
  await saveHeld(held);
  return retry;
}

function schedule(delay = 400, retier = false) {
  if (retier) retierPending = true;
  if (timer) return;
  timer = setTimeout(() => {
    const retierNow = retierPending;
    retierPending = false;
    timer = undefined;
    serialize(async () => {
      if (await organizeAll(retierNow)) schedule(1500);
    }).catch((error) => console.error('Tab Lantern grouping', error));
  }, delay);
}

export async function setAutoGroup(on) {
  await chrome.storage.local.set({ autoGroup: on });
  if (on) {
    schedule(100, true);
    return;
  }
  await serialize(async () => {
    const groups = (await chrome.tabGroups.query({})).filter(tierOf);
    const tabs = (await chrome.tabs.query({})).filter((tab) => !isStreamingTab(tab) && groups.some((group) => group.id === tab.groupId));
    if (tabs.length) await chrome.tabs.ungroup(tabs.map((tab) => tab.id));
  });
}

chrome.tabs.onCreated.addListener((tab) => {
  // The browser fills in the opener just after the tab is created, so look the tab up again.
  if (!tab.active) {
    serialize(async () => {
      const current = await chrome.tabs.get(tab.id).catch(() => null);
      if (!current || current.active || isStreamingTab(current) || current.openerTabId === undefined) return;
      const held = await heldTabs();
      held.unseen.add(tab.id);
      await saveHeld(held);
    });
  }
  schedule();
});
chrome.tabs.onActivated.addListener(({ tabId }) => {
  serialize(async () => {
    const held = await heldTabs();
    if (held.unseen.delete(tabId)) {
      held.place.add(tabId);
      await saveHeld(held);
    }
  });
  schedule();
});
chrome.tabs.onAttached.addListener(() => schedule());
chrome.tabs.onUpdated.addListener((_id, change) => {
  if (change.url || change.pinned === false || change.groupId !== undefined) schedule();
});
chrome.windows.onCreated.addListener(() => schedule());
chrome.alarms.onAlarm.addListener(({ name }) => {
  // Recount site visits from history first, then re-check every grouped tab.
  if (name === AGE_ALARM) refreshSiteVisits(true).finally(() => schedule(400, true));
});

// Visits age out of their windows, so re-sort every hour even when nothing else changes.
chrome.alarms.get(AGE_ALARM).then((alarm) => {
  if (!alarm) chrome.alarms.create(AGE_ALARM, { periodInMinutes: 60 });
});
chrome.runtime.onStartup.addListener(() => schedule(1500, true));
schedule(400, true);
