# Chrome Web Store listing: Tab Lantern

Paste these into the Developer Dashboard. Upload `tab-lantern.zip` from the `store/` folder.

**Summary (132 chars max)**
Sorts your open tabs into Frequent, Some frequency and Infrequent groups by how often you visit each site.

**Category:** Productivity / Workflow & Planning

**Description**
Sorts your open tabs into color-coded groups by how often you actually visit each site.

Too many tabs? Tab Lantern ranks every open tab by how often you really use it and files it into one of three tab groups. There are only ever three, with no duplicates: each stays in whichever window it is in, and tabs in other windows stay ungrouped.

- 🟢 **Frequent**: sites you visit all the time
- 🟡 **Some frequency**: sites you come back to now and then
- 🔴 **Infrequent**: tabs you opened once and forgot (this group starts collapsed)

The popup lists your tabs by priority, has a search box, and a **Highlight** button that selects every tab you seldom revisit so you can close them in one keystroke.

Open source: https://github.com/colinrobertson536-oss/tab-lantern

## Privacy tab

**Single purpose:** Organizes the user's open tabs into three priority tab groups based on how often they visit each site.

**Permission justifications**
- **tabs**: Reads open tabs' addresses and titles to rank them and list them in the popup.
- **tabGroups**: Creates and updates the three priority tab groups.
- **history**: Counts how many times each site was visited in the last 30 days to rank tabs.
- **storage**: Stores hashed page-visit counts and the auto-group setting locally.
- **alarms**: Re-checks tab groups once an hour as visits age out.

**Remote code:** No, all code is packaged in the extension.

**Data usage:** Web history (read locally to count visits; never transmitted). Stored data is hashed visit counts kept in chrome.storage.local. Tick the three certification boxes (no selling, no unrelated use, no creditworthiness use).

**Privacy policy URL:** https://github.com/colinrobertson536-oss/tab-lantern/blob/main/PRIVACY.md

## Images
- Icon: 128×128 (in `icons/`)
- Screenshots: at least one, 1280×800 (see `store/` for what's ready)
