importScripts('bookmarks.js');

const resumeKey = tabId => `resume:${tabId}`;

async function openBookmark({ url, scrollY }) {
  const tab = await chrome.tabs.create({ url });
  await chrome.storage.session.set({ [resumeKey(tab.id)]: { url, scrollY } });
}

async function takePosition(sender) {
  const key = resumeKey(sender.tab.id);
  const { [key]: resume } = await chrome.storage.session.get(key);
  if (!resume) return;

  await chrome.storage.session.remove(key);
  if (resume.url === sender.url) return resume.scrollY;
}

async function handleCommand(command, sender) {
  if (command.type === 'loaded') return takePosition(sender);

  const { bookmarks = [] } = await chrome.storage.local.get('bookmarks');
  const bookmark = command.key && bookmarks.find(b => bookmarkKey(b) === command.key);
  if (command.key && !bookmark) {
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
      if (command.scrolledAt <= bookmark.scrolledAt) return;
      // Preserve the original key of a pre-ID bookmark as it moves between chapters.
      if (bookmark.url !== command.url) bookmark.id ??= bookmark.url;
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
