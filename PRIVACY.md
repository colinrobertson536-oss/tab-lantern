# Tab Lantern privacy policy

Updated December 13, 2026 · Version 3.0.0

Tab Lantern uses your browsing history and open tabs to organize tabs by visit frequency and let you search them. It processes this information on your device. It has no analytics or developer server and does not sell or send your browsing data to third parties.

## What Tab Lantern reads and stores

- **Open tabs.** Tab Lantern reads tab titles, URLs and group information to search, identify and group tabs. It does not run in incognito mode.
- **Browsing history.** Tab Lantern reads Chrome history and visit times for the past 30 days. It stores site hostnames in readable form with their visit counts and a refresh timestamp in Chrome's local extension storage. It refreshes these counts hourly. The 30 days describe the counting window, not a deletion deadline for all stored data.
- **Page visits.** Tab Lantern stores visit statistics locally using SHA-256 hashes of page addresses as identifiers. These hashes are separate from the readable site hostnames.
- **Settings and temporary state.** Local storage remembers your automatic grouping preference. Session storage tracks temporary tab identifiers, grouping state and the last visit to avoid counting duplicates.

## Your controls

You can turn off automatic grouping in Settings. To remove all extension data, uninstall Tab Lantern from Chrome. This does not delete Chrome's own browsing history.

For questions, [open a GitHub issue](https://github.com/colinrobertson536-oss/tab-lantern/issues). Please leave private browsing details out of public reports.
