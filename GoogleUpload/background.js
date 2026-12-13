importScripts('bookmarks.js');

const resumeKey = tabId => `resume:${tabId}`;

async function openBookmark({ id, url, scrollY, fuzzyURL }) {
  const tab = await chrome.tabs.create({ url });
  await chrome.storage.session.set({ [resumeKey(tab.id)]: { id, url, scrollY, fuzzyURL } });
}

async function takeResume(sender) {
  const key = resumeKey(sender.tab.id);
  const { [key]: resume } = await chrome.storage.session.get(key);
  if (!resume) return;

  if (resume.url === sender.url) {
    // Remember the chosen row across reloads, but apply its position only once.
    await chrome.storage.session.set({ [key]: { id: resume.id } });
    return resume;
  }
  if (!resume.url) {
    const { bookmarks = [] } = await chrome.storage.local.get('bookmarks');
    const selected = bookmarks.find((b, i) => bookmarkId(b, i) === resume.id);
    if (selected && matchesPage(selected, sender.url)) {
      return { id: resume.id, url: sender.url, fuzzyURL: selected.fuzzyURL };
    }
  }
  await chrome.storage.session.remove(key);
}

async function handleCommand(command, sender) {
  if (command.type === 'takeResume') return takeResume(sender);

  const { bookmarks = [] } = await chrome.storage.local.get('bookmarks');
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

  const bookmark = command.id && bookmarks.find((b, i) => bookmarkId(b, i) === command.id);
  if (!bookmark && command.type !== 'add' && command.type !== 'clear') {
    return { bookmarks, message: 'This bookmark no longer exists.' };
  }

  switch (command.type) {
    case 'resume':
      return openBookmark({ ...bookmark, id: command.id });
    case 'add':
      if (bookmarks.some(b => matchesPage(b, command.bookmark.url))) {
        return { bookmarks, message: 'Already bookmarked.' };
      }
      bookmarks.push({ ...command.bookmark, id: crypto.randomUUID() });
      break;
    case 'progress':
      if (command.scrolledAt <= (bookmark.scrolledAt ?? 0)) return;
      bookmark.url = command.url;
      bookmark.scrollY = command.scrollY;
      bookmark.scrolledAt = command.scrolledAt;
      break;
    case 'rename':
      bookmark.title = command.title;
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
  if (command.type !== 'progress') return { bookmarks };
}

// Chrome storage has no atomic read-modify-write operation for the bookmarks array.
let pending = Promise.resolve();
chrome.runtime.onMessage.addListener((command, sender, respond) => {
  pending = pending.then(() => handleCommand(command, sender)).then(respond, () => {
    respond({ message: 'Could not complete that action. Try again.' });
  });
  return true;
});

chrome.tabs.onRemoved.addListener(async tabId => {
  await pending;
  await chrome.storage.session.remove(resumeKey(tabId));
});
