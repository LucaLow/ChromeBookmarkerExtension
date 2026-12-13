document.addEventListener('DOMContentLoaded', () => {
  const searchInput = document.getElementById('search');
  const addBookmarkBtn = document.getElementById('add-bookmark');
  const bookmarksList = document.getElementById('bookmarks-list');
  const clearBookmarksBtn = document.getElementById('clear-bookmarks');
  const notification = document.getElementById('notification');

  let state = {
    bookmarks: [],
    searchQuery: '',
    currentTab: null,
  };

  const setState = (newState) => {
    state = { ...state, ...newState };
    render();
  };
  
  let notificationTimer;
  const showNotification = (message) => {
    notification.textContent = message;
    notification.classList.add('show');
    clearTimeout(notificationTimer);
    notificationTimer = setTimeout(() => {
      notification.classList.remove('show');
    }, 2000);
  };

  const render = () => {
    const filteredBookmarks = state.bookmarks.filter(b => 
      b.title.toLowerCase().includes(state.searchQuery.toLowerCase())
    );
    renderBookmarks(filteredBookmarks);
    updateAddButton();
  };

  const updateAddButton = () => {
    const url = state.currentTab?.url;
    const bookmarked = url && state.bookmarks.some(b => matchesPage(b, url));
    addBookmarkBtn.disabled = !url || bookmarked;
    addBookmarkBtn.textContent = bookmarked ? 'Bookmarked' : 'Bookmark This Page';
  };

  const renderBookmarks = (bookmarks) => {
    bookmarksList.innerHTML = '';
    if (bookmarks.length === 0) {
      const emptyMessage = document.createElement('li');
      emptyMessage.className = 'empty-state';
      const searching = state.bookmarks.length > 0;
      emptyMessage.innerHTML = `
        <div class="empty-icon">🔖</div>
        <div>${searching ? 'No matching bookmarks.' : 'No bookmarks yet.'}</div>
        <div class="empty-subtext">${searching ? 'Try another title.' : 'Click "Bookmark This Page" to save a page.'}</div>
      `;
      bookmarksList.appendChild(emptyMessage);
      return;
    }
    
    bookmarks.forEach((bookmark) => {
      const listItem = document.createElement('li');
      listItem.className = 'bookmark-item relative';

      const favIcon = document.createElement('img');
      favIcon.src = bookmark.favIconUrl || 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
      favIcon.className = 'favicon';
      listItem.appendChild(favIcon);

      const id = bookmark.id ?? bookmarkId(bookmark, state.bookmarks.indexOf(bookmark));
      const link = document.createElement('a');
      link.href = bookmark.url;
      link.textContent = bookmark.title;
      link.title = bookmark.url;
      link.addEventListener('click', async (e) => {
        e.preventDefault();
        const tab = state.currentTab;
        if (tab?.url && matchesPage(bookmark, tab.url)) {
          // The active tab can predate installation or block content scripts.
          await chrome.tabs.sendMessage(tab.id, { type: 'flush' }).catch(() => {});
        }
        runCommand({ type: 'resume', id });
      });

      const editInput = document.createElement('input');
      editInput.type = 'text';
      editInput.setAttribute('aria-label', 'Bookmark title');
      editInput.className = 'edit-input hidden';
      editInput.value = bookmark.title;

      const actions = document.createElement('div');
      actions.className = 'bookmark-actions';

      const contextMenu = document.createElement('div');
      contextMenu.className = 'context-menu hidden';

      const editButton = document.createElement('button');
      editButton.textContent = 'Edit';
      editButton.addEventListener('click', () => {
        link.classList.add('hidden');
        editInput.classList.remove('hidden');
        editInput.focus();
        contextMenu.classList.add('hidden');
      });

      const deleteButton = document.createElement('button');
      deleteButton.textContent = 'Delete';
      deleteButton.addEventListener('click', () => {
        runCommand({ type: 'delete', id }, 'Bookmark deleted!');
      });

      contextMenu.appendChild(editButton);
      contextMenu.appendChild(deleteButton);

      const contextMenuBtn = document.createElement('button');
      contextMenuBtn.textContent = '...';
      contextMenuBtn.setAttribute('aria-label', `Actions for ${bookmark.title}`);
      contextMenuBtn.className = 'context-menu-btn';
      contextMenuBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const opening = contextMenu.classList.contains('hidden');
        closeAllContextMenus();
        if (opening) contextMenu.classList.remove('hidden');
      });

      actions.appendChild(contextMenuBtn);
      actions.appendChild(contextMenu);

      const saveEdit = () => {
        const newTitle = editInput.value.trim();
        editInput.value = newTitle || bookmark.title;
        if (newTitle && newTitle !== bookmark.title) {
          runCommand({ type: 'rename', id, title: newTitle }, 'Bookmark updated!');
        }
        link.classList.remove('hidden');
        editInput.classList.add('hidden');
      };

      editInput.addEventListener('blur', saveEdit);
      editInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          editInput.blur();
        }
      });
      
      listItem.appendChild(link);
      listItem.appendChild(editInput);
      listItem.appendChild(actions);
      bookmarksList.appendChild(listItem);
    });
  };

  const loadInitialData = async () => {
    try {
      const [currentTab] = await chrome.tabs.query({ active: true, currentWindow: true });
      setState({ currentTab, bookmarks: await readBookmarks() });
    } catch {
      showNotification('Could not load bookmarks. Reopen BookMarker and try again.');
    }
  };

  const runCommand = async (command, success) => {
    try {
      const result = await chrome.runtime.sendMessage(command);
      if (result?.bookmarks) setState({ bookmarks: result.bookmarks });
      const message = result?.message || success;
      if (message) showNotification(message);
    } catch {
      showNotification('Could not complete that action. Try again.');
    }
  };

  const addBookmark = async () => {
    const tab = state.currentTab;
    if (!tab) return;

    addBookmarkBtn.disabled = true;
    try {
      const [capture] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => ({ url: location.href, scrollY: window.scrollY }),
      });
      if (capture?.result?.url !== tab.url) {
        showNotification('The page changed. Reopen BookMarker and try again.');
        return;
      }
      const bookmark = {
        url: tab.url,
        title: tab.title || tab.url,
        scrollY: capture.result.scrollY,
        favIconUrl: tab.favIconUrl,
        fuzzyURL: bookmarkFolder(tab.url),
      };
      await runCommand({ type: 'add', bookmark }, 'Bookmark added!');
    } catch {
      showNotification("Can't save a reading position on this page.");
    } finally {
      updateAddButton();
    }
  };

  searchInput.addEventListener('input', (e) => {
    setState({ searchQuery: e.target.value });
  });

  addBookmarkBtn.addEventListener('click', addBookmark);
  clearBookmarksBtn.addEventListener('click', () => {
    runCommand({ type: 'clear' }, 'All bookmarks cleared!');
  });

  const closeAllContextMenus = () => {
    document.querySelectorAll('.context-menu').forEach(menu => {
      menu.classList.add('hidden');
    });
  };

  document.addEventListener('click', closeAllContextMenus);

  loadInitialData();
});
