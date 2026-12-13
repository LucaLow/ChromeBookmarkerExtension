const list = document.getElementById('bookmarks-list');
const tools = document.getElementById('library-tools');
const search = document.getElementById('search');
const notification = document.getElementById('notification');
const clearDialog = document.getElementById('clear-dialog');
const saveButtons = {
  page: document.getElementById('save-page'),
  book: document.getElementById('add-bookmark'),
};

let currentTab;
let bookmarks = [];
let capturing = false;
let notificationTimer;

function notify(message) {
  clearTimeout(notificationTimer);
  notification.textContent = message;
  notification.classList.add('show');
  notificationTimer = setTimeout(() => notification.classList.remove('show'), 4000);
}

function updateSaveButtons() {
  const url = currentTab?.url;
  for (const [mode, button] of Object.entries(saveButtons)) {
    const saved = url && bookmarks.some(b => bookmarkMode(b) === mode && matchesPage(b, url));
    button.disabled = !currentTab || capturing || !!saved;
    button.querySelector('use').setAttribute('href', saved ? '#check' : '#' + mode);
    button.querySelector('span').textContent = mode === 'page'
      ? (saved ? 'Page saved' : 'Save this page')
      : (saved ? 'Tracking this book' : 'Track this book');
  }
}

async function runCommand(command, success) {
  try {
    const result = await chrome.runtime.sendMessage(command);
    if (result?.bookmarks) {
      bookmarks = result.bookmarks;
      if (!bookmarks.length || (command.type === 'capture' && !result.message)) {
        search.value = '';
        list.scrollTop = 0;
      }
      render();
      updateSaveButtons();
    }
    if (result?.message) notify(result.message);
    else if (success && result?.bookmarks) notify(success);
    else if (success) notify('Could not complete that action. Try again.');
  } catch {
    notify('Could not complete that action. Try again.');
  }
}

async function capture(mode) {
  const tab = currentTab;
  if (!tab?.url) {
    notify("Can't save a reading position on this page.");
    return;
  }
  capturing = true;
  updateSaveButtons();
  await runCommand({ type: 'capture', tabId: tab.id, url: tab.url, mode },
    mode === 'page' ? 'Page saved. Click its title to resume.' : 'Book tracked. Click its title to resume.');
  capturing = false;
  updateSaveButtons();
}

async function resume(bookmark, id) {
  if (currentTab?.url && matchesPage(bookmark, currentTab.url)) {
    // The tab can predate installation or block content scripts.
    await chrome.tabs.sendMessage(currentTab.id, { type: 'flush' }).catch(() => {});
  }
  await runCommand({ type: 'resume', id });
}

function relativeTime(timestamp) {
  const minutes = Math.floor((Date.now() - timestamp) / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return minutes + 'm ago';
  if (minutes < 1440) return Math.floor(minutes / 60) + 'h ago';
  const days = Math.floor(minutes / 1440);
  if (days < 7) return days + 'd ago';
  if (days < 30) return Math.floor(days / 7) + 'w ago';
  if (days < 365) return Math.floor(days / 30) + 'mo ago';
  return Math.floor(days / 365) + 'y ago';
}

function siteName(url) {
  try {
    const site = new URL(url);
    return site.hostname.replace(/^www\./, '') || site.protocol;
  } catch {
    return url;
  }
}

function wireActions(row, id, link) {
  const toggle = row.querySelector('.context-menu-btn');
  const menu = row.querySelector('.context-menu');
  const input = row.querySelector('.edit-input');
  toggle.setAttribute('aria-label', `Actions for ${link.textContent}`);
  toggle.popoverTargetElement = menu;
  menu.addEventListener('beforetoggle', event => {
    if (event.newState !== 'open') return;
    const rect = toggle.getBoundingClientRect();
    menu.style.right = (window.innerWidth - rect.left + 4) + 'px';
    menu.style.top = Math.min(rect.top, window.innerHeight - 96) + 'px';
  });

  menu.querySelector('.delete').addEventListener('click', () => {
    menu.hidePopover();
    runCommand({ type: 'delete', id }, 'Bookmark deleted.');
  });
  menu.querySelector('.edit').addEventListener('click', () => {
    menu.hidePopover();
    link.hidden = true;
    input.hidden = false;
    input.value = link.textContent;
    input.focus();
    input.select();
  });

  input.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'Escape' || event.key === 'Enter') {
      event.preventDefault();
      if (event.key === 'Escape') input.value = link.textContent;
      input.blur();
      toggle.focus();
    }
  });
  input.addEventListener('blur', () => {
    input.hidden = true;
    link.hidden = false;
    const title = input.value.trim();
    if (title && title !== link.textContent) {
      runCommand({ type: 'rename', id, title }, 'Title updated.');
    }
  });
}

function bookmarkRow({ bookmark, index, lastRead }) {
  const row = document.getElementById('bookmark-row').content.firstElementChild.cloneNode(true);
  const id = bookmarkId(bookmark, index);
  const mode = bookmarkMode(bookmark);
  row.dataset.mode = mode;
  row.querySelector('use').setAttribute('href', '#' + mode);
  row.querySelector('.mode').textContent = mode === 'book' ? 'Book' : 'Page';
  row.querySelector('.site').textContent = siteName(bookmark.url);

  const link = row.querySelector('a');
  link.href = bookmark.url;
  link.textContent = bookmark.title || bookmark.url;
  link.title = `${link.textContent}\n${bookmark.url}`;
  link.addEventListener('click', event => {
    event.preventDefault();
    resume(bookmark, id);
  });

  if (bookmark.chapterTitle && bookmark.chapterTitle !== bookmark.title) {
    const chapter = row.querySelector('.chapter');
    chapter.hidden = false;
    chapter.title = chapter.textContent = bookmark.chapterTitle;
  }
  if (lastRead > 0) {
    const time = row.querySelector('time');
    const date = new Date(lastRead);
    time.hidden = false;
    time.dateTime = date.toISOString();
    time.title = date.toLocaleString();
    time.textContent = relativeTime(lastRead);
  }
  if (Number.isFinite(bookmark.progress)) {
    const progress = row.querySelector('.progress');
    const percent = Math.round(Math.min(100, Math.max(0, bookmark.progress)));
    progress.hidden = false;
    progress.querySelector('strong').textContent = percent + '%';
    progress.querySelector('progress').value = percent;
  }

  wireActions(row, id, link);
  return row;
}

function render() {
  const query = search.value.trim().toLowerCase();
  // Legacy IDs can depend on the original storage index, even after filtering or sorting.
  const rows = bookmarks.map((bookmark, index) => ({
    bookmark,
    index,
    lastRead: Math.max(bookmark.savedAt || 0, bookmark.scrolledAt || 0),
  })).filter(({ bookmark }) => !query ||
    [bookmark.title, bookmark.chapterTitle, bookmark.url].some(value => value?.toLowerCase().includes(query))
  ).sort((a, b) => b.lastRead - a.lastRead);

  tools.hidden = !bookmarks.length;
  document.getElementById('count').textContent = query ? `${rows.length} of ${bookmarks.length}` : bookmarks.length;
  if (rows.length) {
    list.replaceChildren(...rows.map(bookmarkRow));
  } else {
    const template = document.getElementById(bookmarks.length ? 'no-results' : 'getting-started');
    list.replaceChildren(template.content.cloneNode(true));
  }
}

for (const [mode, button] of Object.entries(saveButtons)) {
  button.addEventListener('click', () => capture(mode));
}
search.addEventListener('input', () => {
  list.scrollTop = 0;
  render();
});
list.addEventListener('scroll', () => list.querySelector(':popover-open')?.hidePopover());
document.getElementById('clear-bookmarks').addEventListener('click', () => clearDialog.showModal());
document.getElementById('confirm-clear').addEventListener('click', () => {
  runCommand({ type: 'clear' }, 'All bookmarks cleared.');
});
document.getElementById('settings').addEventListener('click', async () => {
  try {
    await chrome.runtime.openOptionsPage();
  } catch {
    notify('Could not open settings. Try again.');
  }
});

async function load() {
  try {
    [currentTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (currentTab?.id != null) await chrome.tabs.sendMessage(currentTab.id, { type: 'flush' }).catch(() => {});
    bookmarks = await readBookmarks();
    render();
    updateSaveButtons();
  } catch {
    notify('Could not load bookmarks. Reopen BookMarker and try again.');
  }
}

chrome.commands.getAll().then(commands => {
  const shortcut = commands.find(command => command.name === 'save-page')?.shortcut;
  const key = document.getElementById('shortcut');
  if (shortcut) key.textContent = shortcut;
  else key.parentElement.textContent = 'Right-click a page to save your place.';
});
load();
