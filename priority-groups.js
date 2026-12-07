import { rankTabs, tierFor, TIERS } from './model.js';
import { refreshSiteVisits, storedSiteVisits } from './site-history.js';

// There are only ever three of these tab groups in the whole browser: one Frequent (green), one
// Some frequency (yellow) and one Infrequent (red), each in whichever window it already is. A group
// is only made when no copy of it exists in any window; tabs in other windows stay ungrouped, and
// any duplicate copy is dissolved. Only ungrouped tabs and tabs in these three groups are moved;
// groups you make yourself are left alone. Turning auto-grouping off ungroups the three groups.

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
// looked at them; once seen, they're sorted when you switch away. Tabs you open yourself (a new tab,
// a new window, a link you click) are never sorted: they stay exactly where you put them.
async function heldTabs() {
  const { unseenTabs = [], placeTabs = [], manualTabs = [] } =
    await chrome.storage.session.get(['unseenTabs', 'placeTabs', 'manualTabs']);
  return { unseen: new Set(unseenTabs), place: new Set(placeTabs), manual: new Set(manualTabs) };
}

function saveHeld({ unseen, place, manual }) {
  return chrome.storage.session.set({ unseenTabs: [...unseen], placeTabs: [...place], manualTabs: [...manual] });
}

// Which priority a group is, by its name. (A recolored "Frequent" is still Frequent: matching on
// color too made a second "Frequent" whenever a group's color changed.)
function tierOf(group) {
  if (group.shared) return undefined;
  return PRIORITIES.find(([, style]) => group.title === style.label)?.[0];
}

// The one group each priority lives in across every window, and the priority of every one of our
// groups, so copies can be merged or dissolved. With copies, the biggest survives, then the oldest.
function ourGroups(groups, tabs) {
  const size = new Map();
  for (const tab of tabs) size.set(tab.groupId, (size.get(tab.groupId) ?? 0) + 1);
  const destinations = {};
  const tierByGroup = new Map();
  for (const group of groups) {
    const tier = tierOf(group);
    if (!tier) continue;
    tierByGroup.set(group.id, tier);
    const best = destinations[tier];
    const bigger = (size.get(group.id) ?? 0) - (size.get(best?.id) ?? 0);
    if (!best || bigger > 0 || (bigger === 0 && group.id < best.id)) destinations[tier] = group;
  }
  return { destinations, tierByGroup };
}

// Groups and unpinned tabs in every window being sorted; `tabs` is just this window's.
async function windowState(windowId, windowIds) {
  const [groups, allTabs] = await Promise.all([
    chrome.tabGroups.query({}),
    chrome.tabs.query({ pinned: false }),
  ]);
  const everyTab = allTabs.filter((tab) => windowIds.has(tab.windowId));
  return {
    groups: groups.filter((group) => windowIds.has(group.windowId)),
    everyTab,
    tabs: everyTab.filter((tab) => tab.windowId === windowId),
  };
}

// Returns true when the browser rejected a move and it should be tried again.
// `retier` re-checks tabs already in a group against their visits (done hourly). Otherwise only
// ungrouped tabs are placed, so tabs don't shuffle while you browse.
async function organizeWindow(window, windowIds, retier, held, focusedId, visitStats, siteVisits) {
  const start = await windowState(window.id, windowIds);
  const ranked = new Map((await rankTabs(start.tabs, visitStats, ROOT, undefined, siteVisits)).map((tab) => [tab.id, tab]));
  const startGroups = ourGroups(start.groups, start.everyTab).tierByGroup;
  const startTier = new Map(start.tabs.map((tab) => [tab.id, startGroups.get(tab.groupId)]));
  let retry = false;

  for (const [tier, style] of PRIORITIES) {
    // Moving a group's last tab removes the group, so look up each destination from the live state.
    const { groups, tabs, everyTab } = await windowState(window.id, windowIds);
    const { destinations, tierByGroup } = ourGroups(groups, everyTab);
    const destination = destinations[tier];
    // This priority's one group is in another window: tabs here stay out of it, so no second copy
    // is ever made (a copy already here is dissolved below).
    if (destination && destination.windowId !== window.id) continue;
    if (destination && destination.color !== style.color) {
      await chrome.tabGroups.update(destination.id, { color: style.color }).catch(() => { retry = true; });
    }

    const members = tabs.filter((tab) => {
      if (tab.groupId === destination?.id) return false;
      // Groups you made yourself are yours.
      if (tab.groupId !== NO_GROUP && !tierByGroup.has(tab.groupId)) return false;
      // The tab you're on stays put; it's sorted once you switch to another tab.
      if (tab.active && window.id === focusedId) return false;
      if (held.unseen.has(tab.id)) return false;
      if (held.manual.has(tab.id)) return false;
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

  // Dissolve any copy of a priority group that isn't the surviving one (a duplicate in this window,
  // or one whose priority already lives in another window), so there are never more than three.
  const { groups, tabs, everyTab } = await windowState(window.id, windowIds);
  const { destinations, tierByGroup } = ourGroups(groups, everyTab);
  const keep = new Set(Object.values(destinations).map((group) => group.id));
  const copies = tabs.filter((tab) => tierByGroup.has(tab.groupId) && !keep.has(tab.groupId)).map((tab) => tab.id);
  if (copies.length) await chrome.tabs.ungroup(copies).catch(() => { retry = true; });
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
  const windowIds = new Set(windows.map((window) => window.id));
  // The window you're in goes first, so a group that doesn't exist yet appears there.
  windows.sort((a, b) => (b.id === focused?.id) - (a.id === focused?.id));
  for (const window of windows) {
    if (await organizeWindow(window, windowIds, retier, held, focused?.id, visitStats, siteVisits)) retry = true;
  }

  // Tabs that were waiting to be placed are done once they're no longer the tab you're on.
  const open = new Map((await chrome.tabs.query({})).map((tab) => [tab.id, tab]));
  for (const id of held.place) {
    const tab = open.get(id);
    if (!tab || !(tab.active && tab.windowId === focused?.id)) held.place.delete(id);
  }
  for (const id of held.unseen) if (!open.has(id)) held.unseen.delete(id);
  for (const id of held.manual) if (!open.has(id)) held.manual.delete(id);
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
    const tabs = (await chrome.tabs.query({})).filter((tab) => groups.some((group) => group.id === tab.groupId));
    if (tabs.length) await chrome.tabs.ungroup(tabs.map((tab) => tab.id));
  });
}

chrome.tabs.onCreated.addListener((tab) => {
  // The browser fills in the opener just after the tab is created, so look the tab up again.
  if (tab.active) {
    // You opened this tab yourself and are looking at it: leave it where it is.
    serialize(async () => {
      const held = await heldTabs();
      held.manual.add(tab.id);
      await saveHeld(held);
    });
  } else {
    serialize(async () => {
      const current = await chrome.tabs.get(tab.id).catch(() => null);
      if (!current || current.active || current.openerTabId === undefined) return;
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
// A group closed or dragged to another window can change which copy should survive.
chrome.tabs.onRemoved.addListener(() => schedule());
chrome.tabGroups.onRemoved.addListener(() => schedule());
chrome.tabGroups.onUpdated.addListener(() => schedule());
chrome.alarms.onAlarm.addListener(({ name }) => {
  // Recount site visits from history first, then re-check every grouped tab.
  if (name === AGE_ALARM) refreshSiteVisits(true).finally(() => schedule(400, true));
});

// Visits age out of their windows, so re-sort every hour even when nothing else changes.
chrome.alarms.get(AGE_ALARM).then((alarm) => {
  if (!alarm) chrome.alarms.create(AGE_ALARM, { periodInMinutes: 60 });
});
chrome.runtime.onStartup.addListener(() => schedule(1500, true));
// A plain sort (no re-tiering) when this worker wakes: MV3 workers restart every few idle minutes, and
// re-tiering each time moved grouped tabs around far more often than the hourly/startup schedule.
schedule(400);
