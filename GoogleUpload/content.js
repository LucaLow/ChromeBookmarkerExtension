const tracked = new Map();
let selected;
let pendingScroll;
let timer;
let restoredY;

const pendingResume = chrome.runtime.sendMessage({ type: 'takeResume' }).then(resume => {
  if (resume?.id) selected = resume;
});

function track(bookmarks) {
  if (selected && !bookmarks.some((b, i) => bookmarkId(b, i) === selected.id)) selected = undefined;
  tracked.clear();
  bookmarks.forEach((bookmark, index) => {
    const id = bookmarkId(bookmark, index);
    if (bookmark.fuzzyURL) tracked.set(bookmark.fuzzyURL, id);
    tracked.set(bookmark.url, id);
  });
  if (pendingScroll && idForPage(pendingScroll.url) !== pendingScroll.id) {
    cancelPendingScroll();
  }
}

function idForPage(url) {
  if (selected && matchesPage(selected, url)) return selected.id;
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
readBookmarks().then(track);

let scrolling = false;
document.addEventListener('scrollend', () => { scrolling = false; });

function canScroll(event) {
  // A click can start a scripted jump, but it cannot claim a scroll already in flight.
  if (event.type === 'click') return !scrolling;
  if (event.type === 'navigate') {
    return event.userInitiated && event.hashChange && event.navigationType !== 'traverse';
  }
  if (event.type === 'pointerdown') {
    const { clientLeft, clientWidth } = document.documentElement;
    return event.button === 1 || event.clientX < clientLeft || event.clientX >= clientLeft + clientWidth;
  }
  if (event.type === 'keydown') {
    return ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' ', 'Tab'].includes(event.key);
  }
  return event.type === 'touchmove' || (event.deltaY !== 0 && !event.ctrlKey);
}

function watchReaderInput(onInput) {
  const events = new AbortController();
  const handleInput = event => {
    if (!event.isTrusted || !canScroll(event)) return;
    onInput();
    events.abort();
  };
  for (const type of ['wheel', 'touchmove', 'pointerdown', 'keydown', 'click']) {
    window.addEventListener(type, handleInput, { capture: true, passive: true, signal: events.signal });
  }
  window.navigation?.addEventListener('navigate', handleInput, { signal: events.signal });
  return events;
}

let readerInput = false;
let readerScrolled = false;
const loading = watchReaderInput(() => { readerInput = true; });

let historyRestore;
function finishHistoryRestore() {
  historyRestore?.abort();
  historyRestore = undefined;
}

window.navigation?.addEventListener('currententrychange', event => {
  finishHistoryRestore();
  if (event.navigationType !== 'traverse') return;
  saveProgress();
  historyRestore = watchReaderInput(finishHistoryRestore);
  document.addEventListener('scrollend', finishHistoryRestore, { signal: historyRestore.signal });
});

window.addEventListener('scroll', event => {
  scrolling = true;
  if (historyRestore) return;
  if (!readerInput && document.readyState !== 'complete') return;
  if (readerInput) readerScrolled = true;
  if (window.scrollY === restoredY) return;
  restoredY = undefined;
  const url = location.href;
  const id = idForPage(url);
  if (pendingScroll && pendingScroll.id !== id) saveProgress();
  if (!id) return;
  // A page exit can flush a newer scroll before another tab's timer fires.
  pendingScroll = {
    type: 'progress',
    id,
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

window.addEventListener('pageshow', () => {
  // Chrome can dispatch a scroll for its own history restoration after pageshow.
  if (!readerScrolled) restoredY = window.scrollY;
});

window.addEventListener('load', async () => {
  await pendingResume;
  loading.abort();
  if (readerScrolled) return;

  // A native fragment jump can continue after load, including on reload.
  if (!readerInput && location.hash && document.querySelector(':target')) {
    finishHistoryRestore();
    historyRestore = watchReaderInput(finishHistoryRestore);
  }

  if (!Number.isFinite(selected?.scrollY) || location.href !== selected.url) return;
  cancelPendingScroll();
  const restore = () => {
    if (!selected || location.href !== selected.url) return;
    window.scrollTo({ top: selected.scrollY, behavior: 'instant' });
    restoredY = window.scrollY;
  };
  restore();
  if (historyRestore) {
    document.addEventListener('scrollend', restore, { once: true, signal: historyRestore.signal });
  }
}, { once: true });
