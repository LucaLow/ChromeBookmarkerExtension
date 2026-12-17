# Save Scroll Position & Resume Reading – BookMarker

[Get BookMarker in the Chrome Web Store](https://chromewebstore.google.com/detail/idplfcdllpmnoffakkpbobggbamjhamk?utm_source=github&utm_medium=referral&utm_campaign=bookmarker_21)

This checkout contains version 2.1.1. The version available in the store may differ.

## Save and resume

1. Open a long article, scroll partway down and open BookMarker.
2. Choose **Save this page** for a single article. Choose **Track this book** for chapters that share a URL folder.
3. Continue reading. BookMarker updates your position when you stop scrolling. Close the tab when you’re done.
4. Open BookMarker and click a title under **Continue reading**. It opens in a new tab at the saved position. The percentage shows progress on that page.

Right-click a page for either save option. The default page shortcut is **Alt+Shift+S** on Windows and Linux or **Option+Shift+S** on macOS. Change it at `chrome://extensions/shortcuts`.

Search by title, chapter or site. Use the three dots to rename or delete one entry. **Clear All** asks before removing the library.

## Reading guides

* [Keep a reading list in Chrome](https://luca.lowndes.net/notes/reading-list-in-chrome)
* [Use BookMarker as a reading tracker](https://luca.lowndes.net/notes/reading-tracker-for-chrome)
* [Continue reading on another computer](https://luca.lowndes.net/notes/continue-reading-in-chrome)

## What counts as a page or book

* A new page bookmark keeps query parameters and treats section fragments as positions within one page. Articles under the same folder can have separate bookmarks.
* A new book follows pages in the same folder on the same origin. For example, `https://example.com/novel/1` and `https://example.com/novel/2` share progress. A nested folder or a different subdomain does not. If a site puts unrelated articles in one folder, save each page separately.
* A page and book can overlap. The bookmark you explicitly save or reopen takes precedence in that tab. Older bookmarks retain their existing matching rules in local storage.
* BookMarker tracks the main window. Chrome’s protected pages, embedded readers, separate scrolling panels and pages that load content after restoration can limit support.

## Settings and privacy

Both optional features start off. **Find my place when a page changes** uses a local fingerprint of a nearby paragraph and falls back to the saved pixel position if it can’t find one unique match. Turning it off removes stored fingerprints.

**Chrome Sync** shares addresses, titles, IDs, times and progress using Chrome’s sync storage. Enable it on each participating device. Deletions propagate while sync is on. After sync, BookMarker remembers up to 512 recent deletions. Additional pending records can remain locally while sync is off or fails. A device that misses more can bring back older bookmarks. Disabling sync leaves existing copies in place. Check Settings for errors if the library exceeds Chrome’s limits. A successful local check does not confirm delivery to a second browser.

**Export bookmarks** creates a private JSON file. **Import bookmarks** merges a backup, preserving newer progress. Backups and sync support HTTP and HTTPS addresses without embedded login details. They exclude paragraph fingerprints and icons. The extension has no advertising or analytics code. See the [privacy policy](PrivacyPolicy.md).

## Load from source

Open `chrome://extensions`, enable Developer mode and choose **Load unpacked**. Select `GoogleUpload/` from this checkout. Reload existing reading tabs so the content script can run. Use a separate Chrome profile for tests.

## Development

Use Node.js 22 or later and the lockfile.

```sh
npm ci
npx playwright install chromium
npm test
```

The tests use simulated storage for multi-device cases and isolated Chromium profiles with local pages for the browser tests. They do not require a Google account or change your normal browser profile.

| File in GoogleUpload | Purpose |
| --- | --- |
| manifest.json | Permissions, keyboard command and script registration |
| bookmarks.js | URL matching and legacy bookmark identity |
| background.js | Serialized changes, save actions and per-tab resume state |
| content.js | Scroll handling, recent progress and one-time restoration |
| position.js | Progress calculation and optional paragraph matching |
| library.js | Backup validation, merging and opt-in sync |
| popup.html, popup.js, style.css | Save actions, search and recent reading |
| options.html, options.js, options.css | Settings and backup controls |

Package the contents of `GoogleUpload/` with `manifest.json` at the ZIP root. The old root-level ZIP and CRX are historical artifacts. The [store submission notes](store/README.md) cover the listing, permissions and release checks.

## License

[PolyForm Noncommercial 1.0.0](LICENCE)
