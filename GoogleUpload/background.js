importScripts('bookmarks.js');

const resumeKey = tabId => `resume:${tabId}`;

async function openBookmark({ id, url, scrollY }) {
  const tab = await chrome.tabs.create({ url });
  await chrome.storage.session.set({ [resumeKey(tab.id)]: { id, url, scrollY } });
}

async function takeResume(sender) {
  const key = resumeKey(sender.tab.id);
  const { [key]: resume } = await chrome.storage.session.get(key);
  if (!resume) return;

  await chrome.storage.session.remove(key);
  if (resume.url === sender.url) return resume;
}

async function handleCommand(command, sender) {
  if (command.type === 'takeResume') return takeResume(sender);

  const { bookmarks = [] } = await chrome.storage.local.get('bookmarks');
  if (command.type === 'identify') {
    const legacy = bookmarks.filter(b => !b.id);
    if (legacy.length) {
      for (const entry of legacy) entry.id = crypto.randomUUID();
      await chrome.storage.local.set({ bookmarks });
    }
    return { bookmarks };
  }

  const bookmark = command.id && bookmarks.find(b => b.id === command.id);
  if (!bookmark && command.type !== 'add' && command.type !== 'clear') {
    return { bookmarks, message: 'This bookmark no longer exists.' };
  }

  switch (command.type) {
    case 'resume':
      return openBookmark(bookmark);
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
