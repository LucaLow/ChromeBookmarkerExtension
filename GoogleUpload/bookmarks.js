function bookmarkFolder(url) {
  const path = url.replace(/^https?:\/\/(www\.)?/, '');
  return path.slice(0, path.lastIndexOf('/') + 1);
}

function matchesPage(bookmark, url) {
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
