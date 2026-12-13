const tracked = new Map();
let pendingScroll;
let timer;
let restoredY;

function track(bookmarks) {
  tracked.clear();
  for (const bookmark of bookmarks) {
    if (bookmark.fuzzyURL) tracked.set(bookmark.fuzzyURL, bookmarkKey(bookmark));
    tracked.set(bookmark.url, bookmarkKey(bookmark));
  }
  if (pendingScroll && keyForPage(pendingScroll.url) !== pendingScroll.key) {
    cancelPendingScroll();
  }
}

function keyForPage(url) {
  return tracked.get(url) ?? tracked.get(bookmarkFolder(url));
}

function cancelPendingScroll() {
  clearTimeout(timer);
  pendingScroll = undefined;
}

async function saveProgress() {
  if (!pendingScroll) return;
  const update = pendingScroll;
  cancelPendingScroll();
  await chrome.runtime.sendMessage(update);
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message.type !== 'flush') return;
  saveProgress().then(respond, () => respond());
  return true;
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.bookmarks) {
    track(changes.bookmarks.newValue || []);
  }
});
chrome.storage.local.get('bookmarks').then(({ bookmarks = [] }) => track(bookmarks));

const loading = new AbortController();
let readerInput = false;
let readerScrolled = false;
for (const type of ['wheel', 'touchmove', 'pointerdown', 'keydown']) {
  window.addEventListener(type, event => {
    if (event.isTrusted) readerInput = true;
  }, { capture: true, passive: true, signal: loading.signal });
}

window.addEventListener('scroll', event => {
  if (!readerInput && document.readyState !== 'complete') return;
  if (readerInput) readerScrolled = true;
  if (window.scrollY === restoredY) return;
  restoredY = undefined;
  const url = location.href;
  const key = keyForPage(url);
  if (!key) return;
  // A page exit can flush a newer scroll before another tab's timer fires.
  pendingScroll = {
    type: 'progress',
    key,
    url,
    scrollY: window.scrollY,
    scrolledAt: performance.timeOrigin + event.timeStamp,
  };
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
  loading.abort();
  if (!readerScrolled && Number.isFinite(top) && location.href === url) {
    cancelPendingScroll();
    window.scrollTo({ top, behavior: 'instant' });
    restoredY = window.scrollY;
  }
}

window.addEventListener('load', resumeReading, { once: true });
