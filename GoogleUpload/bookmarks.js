// Original bookmarks used a scheme-less string, including any slashes in the query.
// Keep that matching rule for rows saved before 2.1.
function bookmarkFolder(url) {
  const path = url.replace(/^https?:\/\/(www\.)?/, '');
  return path.slice(0, path.lastIndexOf('/') + 1);
}

function bookmarkMode(bookmark) {
  return bookmark.mode ?? (bookmark.fuzzyURL ? 'book' : 'page');
}

function pageKey(url) {
  return url.split('#', 1)[0];
}

function bookFolder(url) {
  try {
    const page = new URL(url);
    page.search = page.hash = '';
    page.pathname = page.pathname.slice(0, page.pathname.lastIndexOf('/') + 1);
    return page.href;
  } catch {
    return null;
  }
}

function matchesPage(bookmark, url) {
  if (bookmark.mode === 'page') return pageKey(bookmark.url) === pageKey(url);
  if (bookmark.mode === 'book') return !!bookmark.fuzzyURL && bookmark.fuzzyURL === bookFolder(url);
  return bookmark.url === url || bookmark.fuzzyURL === bookmarkFolder(url);
}

// A full profile may have no room to persist IDs. Keep its rows addressable for deletion.
function bookmarkId(bookmark, index) {
  return bookmark.id ?? JSON.stringify([index, bookmark.url, bookmark.fuzzyURL, bookmark.title]);
}

async function readBookmarks() {
  const { bookmarks = [] } = await chrome.storage.local.get('bookmarks');
  if (bookmarks.every(b => b.id)) return bookmarks;

  const result = await chrome.runtime.sendMessage({ type: 'identify' });
  if (!result.bookmarks) throw new Error(result.message);
  return result.bookmarks;
}
