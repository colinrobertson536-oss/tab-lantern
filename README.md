<img src="icons/lantern-128.png" width="72" alt="">

# Tab Lantern

*By [Colin Robertson](https://github.com/colinrobertson536-oss)*

Sorts your open tabs into color-coded groups by how often you actually visit each site.

Too many tabs? Tab Lantern ranks every open tab by how often you really use it and files it into one of three tab groups in each window:

- 🟢 **Frequent**: sites you visit all the time
- 🟡 **Some frequency**: sites you come back to now and then
- 🔴 **Infrequent**: tabs you opened once and forgot (this group starts collapsed)

The popup lists your tabs by priority, has a search box, and a **Highlight** button that selects every tab you seldom revisit so you can close them in one keystroke.

Streaming sites such as Hulu, Netflix, Movie Prime, Prime Video, and Disney+ are skipped by tab grouping, review, and visit counting. Each window keeps its own groups, so you can drag tabs to a window on another monitor.

## How it works

- **Two signals.** Each tab gets the higher of two rankings: visits to that exact page in the last 7 days (counted by the extension) and visits to the whole site in the last 30 days (read from browser history, so ranking is useful from day one).
- **Hysteresis.** A tab needs 20 page visits to become Frequent but only drops out below 15 (sites: 150 / 100). The gap keeps tabs from bouncing between groups.
- **Calm sorting.** New tabs are placed as you browse, but tabs already in a group are only re-checked once an hour, so your tab bar doesn't reshuffle under you. The tab you're on never moves, and tabs opened in the background wait beside their opener until you've looked at them.
- **Your groups are yours.** Groups you create yourself are never touched. Auto-grouping can be turned off in Settings, which removes Tab Lantern's groups.
- **Private by design.** Pages are stored as SHA-256 hashes, never as addresses. Nothing leaves your device.

## Tech

Manifest V3 service worker (ES modules), `tabs`, `tabGroups`, `history`, `storage` and `alarms` APIs. All tab moves are serialized through a promise queue and retried when the browser rejects a move mid-drag. No dependencies, no build step.

## Permissions

| Permission | Why |
|---|---|
| `tabs`, `tabGroups` | read open tabs and put them in groups |
| `history` | count site visits over the last 30 days |
| `storage` | keep visit counts and the on/off setting on this device |
| `alarms` | re-check groups once an hour |

## Install from source

1. Download or clone this repository.
2. Open `chrome://extensions` (or `brave://extensions`, `edge://extensions`) and turn on **Developer mode**.
3. Click **Load unpacked** and choose this folder (the one with `manifest.json`).

## About the author

Built by **Colin Robertson**. I make small, privacy-first tools that fix everyday annoyances in the browser.

- GitHub: [@colinrobertson536-oss](https://github.com/colinrobertson536-oss)

More extensions by me:
- [Inbox Order for Gmail](https://github.com/colinrobertson536-oss/inbox-order): drag-and-drop ordering for Gmail
- [Modern Theme for Old Reddit](https://github.com/colinrobertson536-oss/modern-old-reddit): a modern look for old.reddit.com
- [Calm for YouTube](https://github.com/colinrobertson536-oss/youtube-calm): a quieter YouTube

## License

MIT. See [LICENSE](LICENSE). Privacy policy: [PRIVACY.md](PRIVACY.md).
