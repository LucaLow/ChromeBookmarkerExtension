# BookMarker 2.1 store submission

Use the [existing Chrome Web Store item](https://chromewebstore.google.com/detail/idplfcdllpmnoffakkpbobggbamjhamk). This package and its screenshots describe 2.1. Leave an earlier pending review in place.

1. Confirm the [public policy](https://luca.lowndes.net/notes/BookMarkerPrivacyPolicy) matches [the policy for this release](../PrivacyPolicy.md), including optional sync and paragraph matching.
2. Check the packaged extension in a clean profile and verify sync and deletion in two test profiles connected to the same Google account. Keep a local backup. Use sample bookmarks.
3. In the existing item’s Package tab, upload a ZIP containing the contents of GoogleUpload with manifest.json at the root. The manifest supplies the title and summary. Paste [the plain-text description](description.txt) and upload the five RGB PNGs in [screenshots](screenshots) in numbered order. Each image is 1280 × 800 and shows the working extension with sample reading material.
4. Update the Privacy tab before requesting review. Check disclosures for web history, user activity and website content against the policy. Explain that sync is optional and uses Chrome’s sync storage. Include the context menu permission. There is no remote code.
5. Check all fields and the public policy, then submit the complete update for review. Confirm the version and publication mode shown by the dashboard.

## Suggested single purpose

Save and restore a reader’s place on web pages, including across chapters in the same URL folder.

## Permission justifications

* **storage** saves bookmarks and preferences locally, keeps a temporary resume selection for the right tab and uses Chrome sync storage only when enabled.
* **tabs** identifies the active page, reads its title and address for saving and opens a bookmarked page in a new tab.
* **scripting** captures the selected page’s vertical position, progress and optional paragraph fingerprint when the reader saves it.
* **contextMenus** lets the reader save a page or track chapters from the right-click menu.
* **Site access** allows BookMarker to match saved pages and folders on sites the reader visits and restore or update progress without requiring the popup to be open.

## Reviewer instructions

Open a long, scrollable HTTP or HTTPS article. Scroll halfway down, click Save this page and close the tab. Reopen the extension and click the saved title. Scroll again, then reopen the title to verify the updated position. To check chapter tracking, choose Track this book on one chapter and scroll on a second chapter in the same URL folder. Settings contains optional paragraph matching, JSON backup and Chrome Sync. All core reading features work without signing in.

[Google’s update process](https://developer.chrome.com/docs/webstore/update) · [Store listing guide](https://developer.chrome.com/docs/webstore/best-listing) · [Privacy tab](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy)
