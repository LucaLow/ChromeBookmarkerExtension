# BookMarker – Resume Reading Exactly Where You Left Off

BookMarker is a Chrome extension that upgrades your bookmarks so they remember **exactly where you stopped reading on a page**, not just the page itself. It tracks your scroll position on long articles, documentation, tutorials, and any other web content, then brings you straight back to that spot when you return.

---

## Features

- **Scroll-aware bookmarks**  
  - Save both the page URL and your exact vertical scroll position.  
  - Perfect for long-form articles, docs, tutorials, and forums.

- **Automatic progress tracking**  
  - After you bookmark a page, BookMarker quietly updates your stored scroll position as you keep reading.  
  - You don’t have to manually re-save anything; your progress is kept in sync in the background.

- **Instant resume**  
  - When you reopen a bookmark through the extension, the page is opened and automatically scrolled back to where you left off.  
  - No more skimming, searching, or re-reading to find your place.

- **Clean, modern popup UI**  
  - Compact 500px-wide popup with a modern, neutral theme.  
  - Search bar to quickly find a saved page by title.  
  - “Bookmark This Page” and “Clear All” buttons with clear primary/danger styling.  
  - Scrollable list of saved bookmarks with:
    - Page title
    - Favicon
    - Click-to-resume behavior
    - Per-bookmark context menu (Edit title / Delete)

- **Inline notifications**  
  - Toast-style notification at the bottom of the popup for actions like:
    - Bookmark added
    - Bookmark updated
    - Bookmark deleted
    - All bookmarks cleared

- **Supported pages**
  - BookMarker tracks the main window on pages where Chrome allows the extension to run.
  - If Chrome blocks access, the popup explains why it cannot save a position.

---

## How it works

BookMarker groups pages by folder. For example, `example.com/book/one` and `example.com/book/two` share one bookmark. As you read the next chapter, the bookmark keeps its title and updates its URL and position.

1. The popup captures the active tab's URL and scroll position. It sends changes to the extension's service worker.
2. The content script saves progress half a second after you stop scrolling. It also saves pending progress when you leave the page or resume the bookmark from that tab.
3. The worker stores bookmarks in `chrome.storage.local` and compares scroll times across tabs. BookMarker assigns IDs to older bookmarks so entries with the same URL stay separate. If storage is full, you can still open or delete individual entries.
4. When you click a bookmark, the worker opens a new tab and saves its destination and position in `chrome.storage.session` under that tab's ID. Only that tab can restore the position, and only if the URL matches. If you scroll before the page finishes loading, BookMarker keeps your new position. The position applies once. BookMarker remembers the selected entry in that tab across reloads.

---

## Project structure

The unpacked extension lives in `GoogleUpload/`.

| File | Responsibility |
| --- | --- |
| `manifest.json` | Manifest V3 permissions, popup, content scripts, and service worker |
| `popup.html`, `popup.js`, `style.css` | Search, bookmark controls, and notifications |
| `bookmarks.js` | Shared URL matching and bookmark identity |
| `background.js` | Bookmark changes and pending resume requests |
| `content.js` | Scroll tracking and position restoration |

---

## Installation (From Source)

1. **Clone or download the repository**

   ```bash
   git clone https://github.com/LucaLow/ChromeBookmarkerExtension.git
   cd ChromeBookmarkerExtension/GoogleUpload
   ```

2. **Open Chrome’s Extensions page**

   - Go to `chrome://extensions/` in the address bar.
   - Enable **Developer mode** (top-right toggle).

3. **Load the unpacked extension**

   - Click **“Load unpacked”**.
   - Select the GoogleUpload folder (the one containing manifest.json).

4. **Verify installation**

   - You should see “BookMarker” appear in the list of installed extensions.
   - Pin it to your toolbar if desired.

---

## Usage

1. **Bookmark a page with scroll position**
   - Navigate to any page you want to read.
   - Scroll to where you want to “mark” your place, or just start reading normally.
   - Click the BookMarker extension icon to open the popup.
   - Click **“Bookmark This Page”**.
   - The extension saves:
     - URL
     - Title
     - Favicon
     - Current scroll position

2. **Keep reading normally**
   - As you scroll further down the page, BookMarker’s content script:
     - Tracks `window.scrollY`.
     - Periodically updates the bookmark’s stored scroll position in the background.

3. **Resume later**
   - When you want to resume, open the popup.
   - Use the **Search** bar if you have many bookmarks.
   - Click the bookmark you want to resume.
   - The extension:
     - Opens the page in a new tab.
     - Automatically scrolls to your last saved position.
   - You jump straight back into context, exactly where you stopped.

4. **Manage bookmarks**
   - **Search** – Type in the search field at the top of the popup to filter bookmarks by title.
   - **Edit title** – Click the `...` button on a bookmark, select **Edit**, modify the title, and press Enter or blur the input.
   - **Delete** – Use the bookmark’s context menu and select **Delete**.
   - **Clear all** – Click **“Clear All”** to wipe all bookmarks.

---

## Privacy & Data Handling

BookMarker is intentionally minimal and privacy-focused:

- **Data collected:**
  - Page URL
  - Page title
  - Favicon URL
  - Scroll position (`window.scrollY`) for bookmarked pages
- **Storage location:**
  - Chrome stores bookmarks in `storage.local` and pending resume requests in `storage.session`. Both stay on this device.
- **No external communication:**
  - The extension does **not** send any data to external servers, third parties, or analytics services.
  - It operates entirely within your browser.
- For a more formal statement, see PrivacyPolicy.md.

---

## Permissions Explained

- **`storage`**  
  Used to store your bookmarks (URLs, titles, icons, scroll positions) and the resume state.

- **`tabs`**  
  Used to:
  - Query the current active tab when adding a bookmark.
  - Open new tabs when resuming a bookmark.

- **`scripting`**  
  Used (in MV3) to:
  - Execute small snippets of code in the context of the current tab (e.g., to read `window.scrollY` when you click “Bookmark This Page”).

- **`<all_urls>` (host permissions)**  
  Required so the content script can:
  - Run on sites where Chrome grants the extension access.
  - Monitor scroll position and restore your reading progress.

---

## Development

### Run the browser tests

Use Node.js 22 or later. Run these commands in the repository root.

```bash
npm ci
npx playwright install chromium
npm test
```

The tests load `GoogleUpload/` in temporary Chromium profiles and serve sample pages on the loopback interface. They leave your browser profile and bookmarks untouched.

### Modify the extension

If you want to modify or extend BookMarker:

1. **Edit popup UI/logic**
   - Update popup.html, popup.js, and style.css inside GoogleUpload.
   - For example:
     - Add new buttons or filtering options.
     - Change the styling or layout.
     - Extend the data displayed per bookmark.

2. **Edit scroll tracking / resume behavior**
   - Edit `GoogleUpload/content.js` for page behavior, `background.js` for saved state, and `bookmarks.js` for URL matching.
   - Potential customizations:
     - Change how often scroll position is saved (debounce delay).
     - Add special handling for certain sites or page structures.
     - Extend matching logic for URLs.

3. **Update manifest / permissions**
   - Adjust manifest.json as needed:
     - Change name, description, icons.
     - Add/remove permissions or host permissions.
     - Update version as you ship new releases.

4. **Reload the extension**
   - After making changes:
     - Go to `chrome://extensions/`.
     - Click **“Reload”** on the BookMarker extension.
     - Test changes in a new or existing tab.

---

## Roadmap / Ideas

Possible future improvements you might consider:

- Sync support via `chrome.storage.sync` so bookmarks travel with your Google account.
- Tagging or grouping bookmarks by domain/topic.
- Optional keyboard shortcuts for quick bookmarking/resume actions.
- Export/import of saved bookmarks and positions.
- Support for multiple scroll positions per page (e.g., chapters in long docs).

---

## License
PolyForm Noncommercial License 1.0.0
