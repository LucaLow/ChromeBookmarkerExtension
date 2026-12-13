function bookmarkFolder(url) {
  const path = url.replace(/^https?:\/\/(www\.)?/, '');
  return path.slice(0, path.lastIndexOf('/') + 1);
}

function bookmarkKey(bookmark) {
  return bookmark.fuzzyURL || bookmark.url;
}

function matchesPage(bookmark, url) {
  return bookmark.url === url || bookmark.fuzzyURL === bookmarkFolder(url);
}
