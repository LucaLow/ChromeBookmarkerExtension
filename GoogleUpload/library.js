const library = (() => {
  const maxFileBytes = 10 * 1024 * 1024;
  const bytes = text => new TextEncoder().encode(text);
  const prefix = 'bookmarker:';
  const invalid = 'Choose a valid BookMarker backup with HTTP or HTTPS addresses. No bookmarks were changed.';
  const invalidSync = 'Sync paused because a bookmark has invalid data or an unsupported address. Only HTTP and HTTPS pages can sync.';
  const tooLarge = 'This library exceeds Chrome’s sync limits. Your bookmarks are still saved locally. Export a backup before reducing the library.';
  const syncFailed = 'Could not sync with Chrome. Your bookmarks are saved on this device. Try Sync now again later.';

  function check(valid) {
    if (!valid) throw new Error(invalid);
  }

  function checkTime(value) {
    check(Number.isFinite(value) && value >= 0 && value <= Date.now() + 86400000);
  }

  // One allowlist for both directions of both transports. Never copy an anchor, icon or supplied folder.
  function portable(b) {
    check(b && typeof b.url === 'string' && /^https?:\/\//i.test(b.url) && b.url.length <= 65536);
    const url = new URL(b.url);
    check(!url.username && !url.password && !/[\x00-\x20\x7f]/.test(b.url));
    check(typeof b.title === 'string' && b.title.trim() && b.title.length <= 16384);
    check(Number.isFinite(b.scrollY) && b.scrollY >= 0 && b.scrollY <= Number.MAX_SAFE_INTEGER);
    check(b.mode === undefined || b.mode === 'page' || b.mode === 'book');
    check(b.fuzzyURL === undefined || typeof b.fuzzyURL === 'string');
    const mode = bookmarkMode(b);
    const row = { title: b.title, url: url.href, scrollY: b.scrollY };
    if (b.mode !== undefined) row.mode = mode;
    if (b.id !== undefined) {
      check(typeof b.id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(b.id));
      row.id = b.id;
    }
    if (mode === 'book') row.fuzzyURL = b.mode ? bookFolder(row.url) : bookmarkFolder(row.url);
    if (b.progress !== undefined) {
      check(Number.isFinite(b.progress) && b.progress >= 0 && b.progress <= 100);
      row.progress = b.progress;
    }
    if (b.chapterTitle !== undefined) {
      check(typeof b.chapterTitle === 'string' && b.chapterTitle.length <= 16384);
      row.chapterTitle = b.chapterTitle;
    }
    for (const key of ['savedAt', 'scrolledAt', 'updatedAt', 'renamedAt', 'restoredAt']) {
      if (b[key] === undefined) continue;
      checkTime(b[key]);
      row[key] = b[key];
    }
    return row;
  }

  function backup(bookmarks) {
    const text = JSON.stringify({ format: 'BookMarker', version: 1, bookmarks: bookmarks.map(portable) });
    check(bytes(text).length <= maxFileBytes);
    return text;
  }

  function parseBackup(text) {
    check(bytes(text).length <= maxFileBytes);
    const file = JSON.parse(text);
    if (Array.isArray(file)) return file;
    check(file?.format === 'BookMarker' && file.version === 1 && Array.isArray(file.bookmarks));
    return file.bookmarks;
  }

  function scope(b) {
    if (bookmarkMode(b) === 'book') return 'book:' + (b.mode ? bookFolder(b.url) : bookmarkFolder(b.url));
    return 'page:' + (b.mode ? pageKey(b.url) : b.url);
  }
  const importScope = b => (b.savedAt === undefined ? 'legacy:' : '') + scope(b);
  const edited = b => Math.max(b.updatedAt || 0, b.renamedAt || 0, b.scrolledAt || 0, b.savedAt || 0);
  const moved = b => b.scrolledAt ?? b.savedAt ?? 0;
  const lastChange = b => Math.max(edited(b), b.restoredAt || 0);

  const positionKey = b => JSON.stringify([b.url, b.scrollY, b.progress, b.chapterTitle, b.savedAt, b.scrolledAt]);

  // A rename must not rewind a chapter read elsewhere. Imports keep local data on ties.
  function merge(local, incoming, sync = false) {
    // An older device can keep scrolling under the original title while offline.
    const titleOrder = (incoming.renamedAt || 0) - (local.renamedAt || 0)
      || edited(incoming) - edited(local);
    const positionOrder = moved(incoming) - moved(local);
    const newerTitle = titleOrder > 0 || (sync && titleOrder === 0 && incoming.title > local.title);
    const newerPosition = positionOrder > 0 || (sync && positionOrder === 0 &&
      positionKey(incoming) > positionKey(local));
    const restoredAt = Math.max(local.restoredAt || 0, incoming.restoredAt || 0);
    if (!newerTitle && !newerPosition && restoredAt === (local.restoredAt || 0)) return local;
    const result = newerPosition ? { ...incoming, id: local.id } : { ...local };
    const titleSource = newerTitle ? incoming : local;
    result.title = titleSource.title;
    if (titleSource.renamedAt) result.renamedAt = titleSource.renamedAt;
    if (restoredAt) result.restoredAt = restoredAt;
    result.updatedAt = Math.max(edited(incoming), edited(local));
    return result;
  }

  async function importBookmarks(rows, bookmarks) {
    let added = 0;
    let updated = 0;
    const next = bookmarks.slice();
    try {
      check(Array.isArray(rows) && bytes(JSON.stringify(rows)).length <= maxFileBytes);
      const { syncDeleted = {} } = await chrome.storage.local.get('syncDeleted');
      const occurrences = new Map();
      const byId = new Map(), byScope = new Map();
      function index(row, i) {
        if (row.id) byId.set(row.id, i);
        byScope.set(importScope(row), i);
      }
      next.forEach(index);
      for (const input of rows) {
        const row = portable(input);
        // Pre-ID exports can contain identical entries. Give each occurrence a stable import ID.
        if (!row.id && row.savedAt === undefined) {
          const identity = JSON.stringify([row.url, row.fuzzyURL, row.title, row.scrollY]);
          const occurrence = occurrences.get(identity) || 0;
          occurrences.set(identity, occurrence + 1);
          row.id = 'legacy-' + await digest(identity + ':' + occurrence);
        }
        let i = byId.get(row.id);
        if (i !== undefined) check(importScope(next[i]) === importScope(row));
        // Separate legacy IDs can intentionally share a folder or page.
        if (i === undefined && row.savedAt !== undefined) {
          i = byScope.get(importScope(row));
        }
        if (i === undefined) {
          row.id ??= crypto.randomUUID();
          // A fresh device may not have received the remote deletion yet.
          const deleted = syncDeleted[await syncKey(row)] || 0;
          row.restoredAt = Math.max(Date.now(), deleted) + 1;
          index(row, next.length);
          next.push(row);
          added++;
        } else {
          const merged = merge(next[i], row);
          if (merged !== next[i]) {
            next[i] = merged;
            updated++;
          }
        }
      }
    } catch {
      return { bookmarks, message: invalid };
    }
    if (added || updated) {
      try {
        await chrome.storage.local.set({ bookmarks: next });
      } catch {
        return { bookmarks, message: 'There was not enough space to import the backup. No bookmarks were changed.' };
      }
      await onLocalChange(bookmarks, next);
    }
    return { bookmarks: next, message: 'Imported ' + added + ' new bookmarks. Updated ' + updated + '.' };
  }

  // Independently saved copies of one page/book share a key. Legacy rows keep their own
  // IDs, including deliberate duplicate folders. A deletion stores no title or address.
  async function syncKey(row) {
    const identity = row.savedAt === undefined ? 'legacy:' + row.id : scope(row);
    return prefix + await digest(identity);
  }

  async function digest(identity) {
    const hash = await crypto.subtle.digest('SHA-256', bytes(identity));
    return Array.from(new Uint8Array(hash, 0, 16), n => n.toString(16).padStart(2, '0')).join('');
  }

  function checkQuota(data) {
    const sync = chrome.storage.sync;
    let total = 0;
    if (Object.keys(data).length > sync.MAX_ITEMS) throw new Error(tooLarge);
    for (const [key, value] of Object.entries(data)) {
      const length = bytes(key).length + bytes(JSON.stringify(value)).length;
      total += length;
      if (length > sync.QUOTA_BYTES_PER_ITEM || total > sync.QUOTA_BYTES) throw new Error(tooLarge);
    }
  }

  // Never keep a pending snapshot in a worker timer. Re-read current bookmarks via the
  // command queue when it fires or at browser startup if the worker was interrupted.
  let timer;
  let schedule;
  function requestSync() {
    if (!timer && schedule) timer = setTimeout(() => {
      timer = undefined;
      return schedule();
    }, 3000);
  }

  async function onLocalChange(previous, bookmarks) {
    const { syncEnabled, syncDeleted = {} } = await chrome.storage.local.get(['syncEnabled', 'syncDeleted']);
    if (syncEnabled !== true) return;
    if (bookmarks.length < previous.length) {
      const remaining = new Set(bookmarks.map(b => b.id));
      for (const row of previous) {
        if (remaining.has(row.id)) continue;
        const key = await syncKey(row);
        syncDeleted[key] = Math.max(Date.now(), lastChange(row), syncDeleted[key] || 0);
      }
      await chrome.storage.local.set({ syncDeleted });
    }
    requestSync();
  }

  // One marker per Chrome key would fill all 512 slots even in an empty library.
  // Keep the last 512 deletions in eight chunks, below the 8 KiB limit per item.
  const deletionPrefix = 'removed:';
  const chunkSize = 64;
  const maxDeletions = 512;

  function deletionHistory(deletions) {
    return Object.entries(deletions)
      .sort(([a, at], [b, bt]) => bt - at || a.localeCompare(b))
      .slice(0, maxDeletions);
  }

  async function synchronize(bookmarks, syncDeleted) {
    const remote = await chrome.storage.sync.get(null);
    if (bookmarks.length > chrome.storage.sync.MAX_ITEMS) throw new Error(tooLarge);
    const records = new Map();
    for (const bookmark of bookmarks) {
      const local = bookmark.id ? bookmark : { ...bookmark, id: crypto.randomUUID() };
      const key = await syncKey(portable(local));
      check(!records.has(key));
      records.set(key, { local });
    }
    for (const [key, value] of Object.entries(remote)) {
      if (key.startsWith(deletionPrefix)) {
        check(Array.isArray(value) && value.length <= chunkSize);
        for (const [id, time] of value) {
          check(/^[a-f0-9]{32}$/.test(id));
          checkTime(time);
          syncDeleted[prefix + id] = Math.max(time, syncDeleted[prefix + id] || 0);
        }
        continue;
      }
      if (!key.startsWith(prefix)) continue;
      check(/^[a-f0-9]{32}$/.test(key.slice(prefix.length)));
      if (value?.deletedAt !== undefined) {
        checkTime(value.deletedAt);
        check(Object.keys(value).length === 1);
        syncDeleted[key] = Math.max(value.deletedAt, syncDeleted[key] || 0);
      } else {
        const row = portable(value);
        check(row.id && await syncKey(row) === key);
        const record = records.get(key) || {};
        record.incoming = row;
        records.set(key, record);
      }
    }

    const next = [];
    const patch = {};
    const ids = new Set();
    for (const [key, { local, incoming }] of records) {
      const row = local && incoming ? merge(local, incoming, true) : local || incoming;
      if (syncDeleted[key] >= lastChange(row)) continue;
      delete syncDeleted[key];
      check(!ids.has(row.id));
      ids.add(row.id);
      next.push(row);
      // Keep live tab references stable on devices that saved the same book independently.
      const outgoing = portable(row);
      outgoing.updatedAt = edited(row);
      if (incoming) outgoing.id = incoming.id;
      if (JSON.stringify(outgoing) !== JSON.stringify(incoming)) patch[key] = outgoing;
    }

    const history = deletionHistory(syncDeleted);
    const groups = {};
    const remove = [];
    for (let i = 0; i < maxDeletions; i += chunkSize) {
      const key = deletionPrefix + i / chunkSize;
      const entries = history.slice(i, i + chunkSize).map(([k, time]) => [k.slice(prefix.length), time]);
      if (entries.length && JSON.stringify(entries) !== JSON.stringify(remote[key])) groups[key] = entries;
      if (!entries.length && remote[key]) remove.push(key);
    }
    // Replace deleted rows with small markers before packing. If interrupted, either
    // representation can suppress an old copy and the next pass finishes packing.
    const markers = {};
    for (const [key, deletedAt] of Object.entries(syncDeleted)) {
      if (!remote[key]) continue;
      remove.push(key);
      if (remote[key].deletedAt !== deletedAt) markers[key] = { deletedAt };
    }
    const packed = { ...remote, ...markers, ...groups };
    checkQuota(packed);
    for (const key of remove) delete packed[key];
    // Leave enough slots to replace a full library with compact deletion records.
    const final = { ...packed, ...patch };
    if (Object.keys(final).filter(key => !key.startsWith(deletionPrefix)).length
        > chrome.storage.sync.MAX_ITEMS - maxDeletions / chunkSize) throw new Error(tooLarge);
    checkQuota(final);
    const save = { syncDeleted: Object.fromEntries(history) };
    if (JSON.stringify(next) !== JSON.stringify(bookmarks)) save.bookmarks = next;
    await chrome.storage.local.set(save);
    if (Object.keys(markers).length || Object.keys(groups).length) {
      await chrome.storage.sync.set({ ...markers, ...groups });
    }
    if (remove.length) await chrome.storage.sync.remove(remove);
    if (Object.keys(patch).length) await chrome.storage.sync.set(patch);
    await chrome.storage.local.set({ syncError: '', lastSyncAt: Date.now() });
    return next;
  }

  async function command(command, bookmarks) {
    if (command.type === 'importBookmarks') return importBookmarks(command.bookmarks, bookmarks);
    if (command.type === 'setSync') {
      check(typeof command.enabled === 'boolean');
      await chrome.storage.local.set({ syncEnabled: command.enabled, syncError: '' });
      if (!command.enabled) {
        clearTimeout(timer);
        timer = undefined;
        return { bookmarks };
      }
    }
    const { syncEnabled, syncDeleted = {} } = await chrome.storage.local.get(['syncEnabled', 'syncDeleted']);
    if (syncEnabled !== true) return { bookmarks };
    try {
      return { bookmarks: await synchronize(bookmarks, syncDeleted) };
    } catch (error) {
      let message = syncFailed;
      if (error.message === invalid) message = invalidSync;
      if (error.message === tooLarge) message = tooLarge;
      await chrome.storage.local.set({ syncError: message });
      const current = await chrome.storage.local.get('bookmarks');
      return { bookmarks: current.bookmarks || bookmarks, message };
    }
  }

  return {
    command, onLocalChange, backup, parseBackup, maxFileBytes,
    setScheduler(callback) { schedule = callback; },
  };
})();
