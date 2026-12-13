importScripts('bookmarks.js', 'position.js', 'library.js');

const resumeKey = tabId => `resume:${tabId}`;

async function openBookmark({ id, url, scrollY, mode, fuzzyURL }) {
  const tab = await chrome.tabs.create({ url });
  await chrome.storage.session.set({ [resumeKey(tab.id)]: { id, url, scrollY, mode, fuzzyURL } });
}

async function takeResume(sender) {
  const key = resumeKey(sender.tab.id);
  const { [key]: resume } = await chrome.storage.session.get(key);
  if (!resume) return;

  const { bookmarks = [], textRecovery } = await chrome.storage.local.get(['bookmarks', 'textRecovery']);
  const selected = bookmarks.find((b, i) => bookmarkId(b, i) === resume.id);
  if (selected && resume.url === sender.url) {
    // A slow tab still opens at the requested position. Don't apply a later chapter's anchor.
    await chrome.storage.session.set({ [key]: { id: resume.id } });
    if (textRecovery === true && selected.url === resume.url && selected.scrollY === resume.scrollY) {
      resume.anchor = selected.anchor;
    }
    return resume;
  }
  if (selected && !resume.url && matchesPage(selected, sender.url)) {
    return { id: resume.id, url: sender.url, mode: selected.mode, fuzzyURL: selected.fuzzyURL };
  }
  await chrome.storage.session.remove(key);
}

async function capture({ tabId, url, mode }, bookmarks, textRecovery) {
  if (!['page', 'book'].includes(mode) || !/^(https?|file):/.test(url)) return;
  if (bookmarks.some(b => bookmarkMode(b) === mode && matchesPage(b, url))) {
    return { message: 'Already bookmarked.' };
  }
  try {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId }, func: capturePosition, args: [textRecovery],
    });
    const tab = await chrome.tabs.get(tabId);
    if (result?.url !== url || tab.url !== url || !Number.isFinite(result.scrollY)) return;
    const title = tab.title?.trim() || url;
    const row = { ...result, id: crypto.randomUUID(), mode, title, savedAt: Date.now() };
    if (mode === 'book') {
      row.fuzzyURL = bookFolder(url);
      row.chapterTitle = title;
    }
    return { row };
  } catch {
    // Chrome blocks script injection on protected pages, including the Web Store.
  }
}

async function handleCommand(command, sender) {
  if (command.type === 'takeResume') return takeResume(sender);
  const { bookmarks = [], textRecovery = false } = await chrome.storage.local.get(['bookmarks', 'textRecovery']);
  if (command.type === 'identify') {
    if (bookmarks.every(b => b.id)) return { bookmarks };
    const identified = bookmarks.map(b => b.id ? b : { ...b, id: crypto.randomUUID() });
    try {
      await chrome.storage.local.set({ bookmarks: identified });
      return { bookmarks: identified };
    } catch {
      return { bookmarks };
    }
  }

  if (command.type === 'setTextRecovery') {
    const enabled = command.enabled === true;
    if (!enabled) for (const row of bookmarks) delete row.anchor;
    await chrome.storage.local.set({ textRecovery: enabled, bookmarks });
    return { bookmarks };
  }
  if (['setSync', 'syncChanged', 'syncNow', 'importBookmarks'].includes(command.type)) {
    return library.command(command, bookmarks);
  }

  const previous = bookmarks.slice();
  const bookmark = command.id && bookmarks.find((b, i) => bookmarkId(b, i) === command.id);
  if (!bookmark && command.type !== 'capture' && command.type !== 'clear') {
    return { bookmarks, message: 'This bookmark no longer exists.' };
  }
  switch (command.type) {
    case 'resume':
      return openBookmark({ ...bookmark, id: command.id });
    case 'capture': {
      const result = await capture(command, bookmarks, textRecovery === true);
      if (!result?.row) {
        return { bookmarks, message: result?.message || "Can't save a reading position on this page." };
      }
      bookmarks.push(result.row);
      break;
    }
    case 'progress':
      if (!matchesPage(bookmark, command.url) || command.scrolledAt <= (bookmark.scrolledAt ?? 0)) return;
      bookmark.url = command.url;
      bookmark.scrollY = command.scrollY;
      bookmark.scrolledAt = command.scrolledAt;
      bookmark.progress = command.progress;
      if (bookmarkMode(bookmark) === 'book') bookmark.chapterTitle = command.chapterTitle || command.url;
      if (textRecovery === true && command.anchor) bookmark.anchor = command.anchor;
      else delete bookmark.anchor;
      break;
    case 'rename':
      bookmark.title = command.title;
      bookmark.renamedAt = Date.now();
      break;
    case 'delete':
      bookmarks.splice(bookmarks.indexOf(bookmark), 1);
      break;
    case 'clear':
      bookmarks.length = 0;
      break;
    default:
      throw new Error('Unknown bookmark command');
  }

  await chrome.storage.local.set({ bookmarks });
  if (command.type === 'capture') {
    const { id, url, mode, fuzzyURL } = bookmarks.at(-1);
    // A page and a book can overlap. Remember the explicit choice for this tab.
    await chrome.storage.session.set({ [resumeKey(command.tabId)]: { id } });
    await chrome.tabs.sendMessage(command.tabId, { type: 'select', id, url, mode, fuzzyURL }).catch(() => {});
  }
  await library.onLocalChange(previous, bookmarks);
  if (command.type !== 'progress') return { bookmarks };
}

// Chrome storage has no atomic read-modify-write operation for the bookmarks array.
let pending = Promise.resolve();
function enqueue(command, sender) {
  pending = pending.then(() => handleCommand(command, sender))
    .catch(() => ({ message: 'Could not complete that action. Try again.' }));
  return pending;
}
chrome.runtime.onMessage.addListener((command, sender, respond) => {
  enqueue(command, sender).then(respond);
  return true;
});
chrome.tabs.onRemoved.addListener(async tabId => {
  await pending;
  await chrome.storage.session.remove(resumeKey(tabId));
});

library.setScheduler(() => enqueue({ type: 'syncNow' }));
chrome.runtime.onStartup.addListener(() => enqueue({ type: 'syncNow' }));
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'sync') enqueue({ type: 'syncChanged' });
});

chrome.runtime.onInstalled.addListener(async () => {
  await chrome.contextMenus.removeAll();
  for (const [id, title] of [['page', 'Save this page'], ['book', 'Track this book (same URL folder)']]) {
    chrome.contextMenus.create({ id, title, contexts: ['page', 'selection'], documentUrlPatterns: ['http://*/*', 'https://*/*', 'file:///*'] });
  }
});

async function quickSave(tab, mode) {
  if (tab?.id == null) return;
  const tabId = tab.id;
  const { message } = await enqueue({ type: 'capture', tabId, url: tab.url, mode });
  const badge = message && message !== 'Already bookmarked.' ? '!' : '✓';
  try {
    await chrome.action.setBadgeText({ tabId, text: badge });
    await chrome.action.setTitle({ tabId, title: message || (mode === 'page' ? 'Page saved' : 'Book tracked') });
    setTimeout(() => {
      chrome.action.setBadgeText({ tabId, text: '' }).catch(() => {});
      chrome.action.setTitle({ tabId, title: 'BookMarker' }).catch(() => {});
    }, 2500);
  } catch {
    // The tab closed before the badge could be shown.
  }
}

async function saveWithShortcut(command, tab) {
  if (command !== 'save-page') return;
  if (!tab) [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return quickSave(tab, 'page');
}

function saveFromMenu(info, tab) {
  if (info.pageUrl === tab?.url) return quickSave(tab, info.menuItemId);
}

chrome.commands.onCommand.addListener(saveWithShortcut);
chrome.contextMenus.onClicked.addListener(saveFromMenu);
