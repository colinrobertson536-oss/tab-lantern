import { focusTab, request } from './interface.js';
import { rankTabs, TIERS } from './model.js';

const $ = (id) => document.getElementById(id);
const ROOT = chrome.runtime.getURL('');
chrome.tabs.getCurrent().then((tab) => {
  if (tab) document.body.classList.add('in-tab');
});

let tabs = [];
let currentWindowId;
let autoGroup = true;
let onlyReview = false;
let refreshTimer;
let refreshVersion = 0;

function report(message) {
  $('message').textContent = message;
}

function useRow(row, title, caption, initial) {
  row.querySelector('.tab-name').textContent = title;
  row.querySelector('.tab-meta').textContent = caption;
  row.querySelector('.tab-icon').textContent = initial.toUpperCase();
}

function visitCaption(tab) {
  const parts = [tab.host];
  if (tab.web && tab.siteVisits) parts.push(`${tab.siteVisits} site ${tab.siteVisits === 1 ? 'visit' : 'visits'} this month`);
  if (tab.web && tab.visits) parts.push(`${tab.visits} page ${tab.visits === 1 ? 'visit' : 'visits'} this week`);
  if (tab.active && tab.windowId === currentWindowId) parts.push('Current');
  if (tab.pinned) parts.push('Pinned');
  if (tab.audible) parts.push('Playing');
  return parts.join(' · ');
}

function renderTabs() {
  const candidateCount = tabs.filter((tab) => tab.review).length;
  const windows = new Set(tabs.map((tab) => tab.windowId)).size;
  $('tab-total').textContent = `${tabs.length} ${tabs.length === 1 ? 'tab' : 'tabs'}${windows > 1 ? ` across ${windows} windows` : ' open'}`;
  $('review-card').hidden = tabs.length < 2;
  $('review-caption').textContent = candidateCount ? `${candidateCount} ${candidateCount === 1 ? 'tab' : 'tabs'} you seldom revisit` : 'Your tabs have no review suggestions right now.';
  if (!candidateCount) onlyReview = false;
  $('review-tabs').disabled = !candidateCount;
  $('highlight-tabs').disabled = !tabs.some((tab) => tab.review && tab.windowId === currentWindowId);
  $('review-tabs').textContent = onlyReview ? 'Show all' : 'Review';
  $('review-tabs').setAttribute('aria-pressed', String(onlyReview));

  const search = $('search').value.trim().toLocaleLowerCase();
  const visible = tabs.filter((tab) => (!onlyReview || tab.review)
    && (!search || `${tab.title} ${tab.host}`.toLocaleLowerCase().includes(search)));
  const focusId = document.activeElement?.dataset.tabId;
  const content = document.createDocumentFragment();

  for (const [tier, info] of Object.entries(TIERS)) {
    const rows = visible.filter((tab) => tab.tier === tier);
    if (!rows.length) continue;
    const section = document.createElement('section');
    section.className = `tier tier-${tier}`;

    const heading = document.createElement('h2');
    heading.textContent = `${info.label} · ${rows.length}`;
    const list = document.createElement('ul');
    for (const tab of rows) {
      const row = $('tab-template').content.firstElementChild.cloneNode(true);
      const button = row.querySelector('button');
      button.dataset.tabId = tab.id;
      button.title = tab.title;
      if (tab.active && tab.windowId === currentWindowId) button.setAttribute('aria-current', 'true');
      useRow(row, tab.title, visitCaption(tab), tab.host[0]);
      list.append(row);
    }
    section.append(heading, list);
    content.append(section);
  }

  if (!content.childNodes.length) {
    const empty = document.createElement('p');
    empty.className = 'empty';
    empty.textContent = search ? 'No tabs match your search.' : 'Your open tabs will appear here.';
    content.append(empty);
  }
  $('results').replaceChildren(content);
  $('results').setAttribute('aria-busy', 'false');
  if (focusId) $('results').querySelector(`[data-tab-id="${focusId}"]`)?.focus({ preventScroll: true });
}

function renderGrouping() {
  $('group-note').textContent = autoGroup
    ? 'Tabs are grouped as Frequent, Some frequency and Infrequent in each window.'
    : 'Automatic grouping is off. Turn it on in Settings.';
}

async function refresh() {
  const version = ++refreshVersion;
  try {
    const [window, openTabs, saved] = await Promise.all([
      chrome.windows.getCurrent(),
      chrome.tabs.query({ windowType: 'normal' }),
      chrome.storage.local.get(['visitStats', 'siteVisits', 'autoGroup']),
    ]);
    const ranked = await rankTabs(openTabs, saved.visitStats ?? {}, ROOT, undefined, saved.siteVisits?.hosts ?? {});
    if (version !== refreshVersion) return;
    currentWindowId = window.id;
    tabs = ranked;
    autoGroup = saved.autoGroup !== false;
    renderTabs();
    renderGrouping();
  } catch {
    $('results').setAttribute('aria-busy', 'false');
    report('Couldn’t read your tabs. Reopen Tab Lantern to try again.');
  }
}

function scheduleRefresh() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(refresh, 90);
}

$('search').addEventListener('input', renderTabs);
$('review-tabs').addEventListener('click', () => {
  onlyReview = !onlyReview;
  renderTabs();
  report(onlyReview ? `${tabs.filter((tab) => tab.review).length} review suggestions.` : 'Showing all tabs.');
});

$('results').addEventListener('click', async (event) => {
  const button = event.target.closest('[data-tab-id]');
  if (!button) return;
  try {
    await focusTab(Number(button.dataset.tabId));
    window.close();
  } catch {
    report('Couldn’t switch to that tab. It may have closed.');
    scheduleRefresh();
  }
});

$('highlight-tabs').addEventListener('click', async () => {
  try {
    const count = await request('HIGHLIGHT_TABS', { windowId: currentWindowId });
    report(count ? `Highlighted ${count} ${count === 1 ? 'tab' : 'tabs'}. Press ⌘W to close them, or click any tab to clear.`
      : 'No review suggestions in this window.');
  } catch (error) {
    report(error.message);
  }
});

$('open-settings').addEventListener('click', () => {
  $('auto-group').checked = autoGroup;
  $('settings-message').textContent = '';
  $('settings').showModal();
});

$('close-settings').addEventListener('click', () => $('settings').close());
$('settings-form').addEventListener('submit', (event) => event.preventDefault());

$('auto-group').addEventListener('change', async () => {
  const on = $('auto-group').checked;
  $('auto-group').disabled = true;
  try {
    autoGroup = await request('SET_AUTO_GROUP', { on });
    renderGrouping();
    $('settings-message').textContent = on ? 'Tabs will be grouped.' : 'Grouping is off and its groups were removed.';
  } catch (error) {
    $('auto-group').checked = autoGroup;
    $('settings-message').textContent = error.message;
  } finally {
    $('auto-group').disabled = false;
  }
});

$('clear-visits').addEventListener('click', async () => {
  if (!window.confirm('Clear all visit counts for Tab Lantern?')) return;
  try {
    await request('RESET_VISITS');
    $('settings-message').textContent = 'Visit counts cleared.';
  } catch (error) {
    $('settings-message').textContent = error.message;
  }
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && (changes.visitStats || changes.siteVisits || changes.autoGroup)) scheduleRefresh();
});
for (const event of ['onCreated', 'onRemoved', 'onActivated', 'onAttached', 'onDetached']) {
  chrome.tabs[event].addListener(scheduleRefresh);
}
chrome.tabs.onUpdated.addListener((_id, change) => {
  if (['url', 'title', 'pinned', 'audible', 'groupId'].some((key) => key in change)) scheduleRefresh();
});
chrome.windows.onFocusChanged.addListener(scheduleRefresh);
refresh();
