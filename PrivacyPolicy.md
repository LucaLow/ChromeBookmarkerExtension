# BookMarker privacy policy

Updated 16 December 2026. This policy covers BookMarker 1.0, 2.0 and all 2.1 releases.

BookMarker saves your place in a page so you can pick up where you left off. Bookmarks stay on your device by default. I don't receive your bookmarks, reading positions or browsing history.

## Saved bookmarks

When you save a page, BookMarker stores the full web address, title and scroll position. An address can include search terms, query parameters and fragments. Versions 1.0 and 2.0 may also store a site's icon address. Starting in 2.0, bookmarks have IDs and a time for the latest scroll. Version 2.1 also saves the page or book setting, the current chapter title for a book, progress on the current page and times for saving, importing or editing the bookmark.

On pages where Chrome lets BookMarker run, it checks the page address against your bookmarks on this device. Bookmarks for a book can follow any page in the same URL folder. Scrolling on a matching page can update the saved address, chapter title and position. If a site puts unrelated articles in the same folder, choose **Save this page** in 2.1 to keep them separate. BookMarker doesn't keep a list of every page you visit.

## Local storage

Chrome keeps bookmarks in `storage.local` in your Chrome profile until you delete them or uninstall BookMarker. Version 1.0 also uses local storage to remember which page to reopen. In versions 2.0 and 2.1, Chrome holds a pending address and position in `storage.session` for the tab BookMarker opens. Once the tab takes that position, BookMarker keeps only its bookmark ID for that tab. Closing the tab removes that reference. Restarting Chrome clears session storage.

## Options in 2.1

**Find my place when a page changes** is off by default. When enabled, BookMarker processes nearby paragraph text on matching pages and stores a short numeric fingerprint and screen offset. On reopening, it looks for a unique match. It doesn't save paragraph text. The fingerprints stay on this device, are excluded from backups and sync, and are removed when you turn this setting off.

**Chrome Sync** is off by default. If you turn on **Use Chrome Sync on this device**, BookMarker places full web addresses, titles, bookmark IDs, page or book settings, reading progress and timestamps in Chrome's sync storage. Chrome can send this information to Google and other browsers using your Google account, depending on your Chrome settings. This can include private links and search terms. BookMarker uses the records on devices where you enable this feature to merge bookmarks, positions and deletions. Chrome Sync is subject to [Google's privacy policy](https://policies.google.com/privacy).

Turning off BookMarker sync stops the extension from reading or writing sync records on that device. It leaves existing copies in Chrome and on other devices. If you want to remove synced bookmarks, delete them with sync enabled and allow the changes to reach your other devices before turning sync off.

After a successful sync, BookMarker keeps a hashed identifier and a time for up to 512 recent deletions. Additional deletion records can stay on your device while changes are pending, including when sync is off or fails. These records help keep older copies from bringing a bookmark back. If a device has been offline for more than 512 deletions, some older bookmarks can reappear. Uninstalling BookMarker on one device does not guarantee that other copies are removed. If you turn sync back on, bookmarks still in Chrome can reappear.

**Backups** are JSON files you choose to export. They include addresses, titles, bookmark IDs, settings for each bookmark, reading progress and timestamps. Keep them private. You control where they're saved and when to delete them. Imported bookmarks merge with your library and are included in sync if it's enabled.

## Network requests

Opening a bookmark loads its address in Chrome. The popup in versions 1.0 and 2.0 can also fetch a site's icon. The servers handling those requests can see the requested address and your IP address. BookMarker does not send your saved positions or bookmark IDs with those requests.

## Store analytics

The extension contains no advertising or analytics code. The Chrome Web Store provides aggregate listing and install statistics, including through Google Analytics for the store listing. These statistics do not include the pages you save or your reading progress. I don't sell your data or use it for advertising.

## Chrome permissions

* **Storage** saves bookmarks, settings and tab selections. It also supports optional Chrome Sync in 2.1.
* **Tabs** reads the current tab's address and title when you save a page, and opens saved pages. Earlier versions also use icon addresses.
* **Scripting** captures your position when you save a page and, if enabled, a paragraph fingerprint.
* **Site access** lets BookMarker match, update and restore positions on the sites you read. BookMarker checks navigation, scroll, click and keyboard events to distinguish your actions from automatic browser jumps. It doesn't save keystrokes or clicks.
* **Context menus** adds the right-click save options in 2.1.

## Controls and contact

Open BookMarker and choose the three dots beside a bookmark to edit its title or delete it. Clear All removes the bookmarks in your BookMarker library. Your regular Chrome bookmarks are separate.

I'll announce significant changes through the Chrome Web Store or in the extension. For questions, email [Luca@Lowndes.dev](mailto:Luca@Lowndes.dev).
