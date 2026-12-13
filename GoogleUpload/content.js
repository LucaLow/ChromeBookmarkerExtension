let tracked = new Set();
let pendingScroll;
let timer;
let restoredY;

function track(bookmarks) {
  tracked = new Set(bookmarks.map(bookmarkKey));
  if (pendingScroll && !isTracked(pendingScroll.url)) {
    cancelPendingScroll();
  }
}

function isTracked(url) {
  return tracked.has(url) || tracked.has(bookmarkFolder(url));
}

function cancelPendingScroll() {
  clearTimeout(timer);
  pendingScroll = undefined;
}

function saveProgress() {
  if (!pendingScroll) return;
  chrome.runtime.sendMessage(pendingScroll);
  cancelPendingScroll();
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.bookmarks) {
    track(changes.bookmarks.newValue || []);
  }
});
chrome.storage.local.get('bookmarks').then(({ bookmarks = [] }) => track(bookmarks));

window.addEventListener('scroll', () => {
  if (window.scrollY === restoredY) return;
  restoredY = undefined;
  const url = location.href;
  if (!isTracked(url)) return;
  pendingScroll = { type: 'progress', url, scrollY: window.scrollY };
  clearTimeout(timer);
  timer = setTimeout(saveProgress, 500);
});
window.addEventListener('pagehide', saveProgress);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) saveProgress();
});

async function resumeReading() {
  const url = location.href;
  const top = await chrome.runtime.sendMessage({ type: 'loaded' });
  if (Number.isFinite(top) && location.href === url) {
    cancelPendingScroll();
    window.scrollTo({ top, behavior: 'instant' });
    restoredY = window.scrollY;
  }
}

if (document.readyState === 'complete') resumeReading();
else window.addEventListener('load', resumeReading, { once: true });
