const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');
const source = file => readFileSync(join(__dirname, '..', 'GoogleUpload', file), 'utf8');

function storage(data = {}) {
  return {
    data, reads: 0, writes: 0,
    MAX_ITEMS: 512, QUOTA_BYTES: 102400, QUOTA_BYTES_PER_ITEM: 8192,
    async get(keys) {
      this.reads++;
      if (keys === null) return structuredClone(data);
      return structuredClone(Object.fromEntries([keys].flat().map(key => [key, data[key]])));
    },
    async remove(keys) {
      this.writes++;
      for (const key of keys) delete data[key];
    },
    async set(patch) {
      this.writes++;
      if (this.full) throw Error('Quota exceeded');
      Object.assign(data, structuredClone(patch));
    },
  };
}

function device(bookmarks = [], sync = storage()) {
  const local = storage({ bookmarks: structuredClone(bookmarks) });
  const timers = new Set();
  const library = vm.runInNewContext(source('bookmarks.js') + '\n' + source('library.js') + '\nlibrary', {
    chrome: { storage: { local, sync } }, crypto, TextEncoder, URL,
    setTimeout(fn) { timers.add(fn); return fn; },
    clearTimeout(fn) { timers.delete(fn); },
  });
  const run = async (type, command = {}) => structuredClone(await library.command(
    { type, ...command }, structuredClone(local.data.bookmarks)));
  library.setScheduler(() => run('syncNow'));
  return {
    local, sync, library, run, timers,
    enable: () => run('setSync', { enabled: true }),
    importRows: bookmarks => run('importBookmarks', { bookmarks }),
    async edit(bookmarks) {
      const old = local.data.bookmarks;
      local.data.bookmarks = structuredClone(bookmarks);
      await library.onLocalChange(old, bookmarks);
    },
    async flush() {
      for (const timer of timers) { timers.delete(timer); await timer(); }
      await run('syncNow');
    },
  };
}

const sample = {
  id: 'sample', url: 'https://example.org/story/1', mode: 'book',
  title: 'My book', scrollY: 40, progress: 10, chapterTitle: 'Beginning',
  savedAt: 1, scrolledAt: 2, updatedAt: 2,
  anchor: { fingerprints: ['private-data'] }, favIconUrl: 'https://private-data.example.org',
};

test('export and import use the same allowlist and reject unknown backup versions', async () => {
  const { library, importRows } = device();
  const file = library.backup([sample]);
  assert.doesNotMatch(file, /private-data|anchor|favIconUrl/);
  const [row] = library.parseBackup(file);
  assert.equal(row.fuzzyURL, 'https://example.org/story/');
  assert.equal(row.chapterTitle, 'Beginning');
  assert.equal(row.progress, 10);
  const { bookmarks } = await importRows([{ ...sample, fuzzyURL: 'https://elsewhere.org/' }]);
  assert.ok(bookmarks[0].restoredAt);
  assert.deepEqual(bookmarks.map(({ restoredAt, ...b }) => b), JSON.parse(file).bookmarks);
  assert.throws(() => library.parseBackup('{"format":"BookMarker","version":2,"bookmarks":[]}'));
  assert.equal(library.parseBackup('[]').length, 0);
  assert.throws(() => library.parseBackup(' '.repeat(library.maxFileBytes + 1)));
});

test('one invalid entry rejects the entire import before any writes', async () => {
  const { local, importRows } = device([sample]);
  for (const bad of [
    { url: 'javascript:alert(1)' }, { url: 'file:///etc/passwd' }, { url: 'data:text/html,hi' },
    { url: 'https://user:secret@example.org/' }, { url: 'https://[' }, { title: [] }, { title: '' },
    { id: {} }, { progress: 105 }, { scrollY: -1 }, { scrollY: Infinity }, { scrolledAt: '3' },
    { updatedAt: Number.MAX_SAFE_INTEGER }, { chapterTitle: [] }, { mode: 'all' },
    { url: 'https://another.example/', id: sample.id },
  ]) {
    const result = await importRows([
      { ...sample, id: 'other', url: 'https://other.example/' }, { ...sample, ...bad },
    ]);
    assert.match(result.message, /No bookmarks were changed/);
    assert.deepEqual(result.bookmarks, [sample]);
  }
  assert.equal(local.writes, 0);
  assert.deepEqual(local.data.bookmarks, [sample]);
});

test('legacy exact pages, books and distinct folder IDs round trip without multiplying on repeat', async () => {
  const { importRows, local, library } = device();
  const old = { url: sample.url, title: 'Page', scrollY: 85 };
  const rows = [
    old, { ...old, id: 'a', fuzzyURL: 'example.org/story/', scrollY: 15 },
    { ...old, id: 'b', fuzzyURL: 'example.org/story/', scrollY: 35 },
  ];
  await importRows(rows);
  await importRows(rows);
  assert.deepEqual(local.data.bookmarks.map(b => !!b.fuzzyURL), [false, true, true]);
  const backup = library.parseBackup(library.backup(local.data.bookmarks));
  const other = device();
  await other.importRows(backup);
  const rowsWithoutImportTime = entries => entries.map(({ restoredAt, ...row }) => row);
  assert.deepEqual(rowsWithoutImportTime(other.local.data.bookmarks), rowsWithoutImportTime(local.data.bookmarks));
});

test('import preserves newer progress, merges separately saved copies, and never clears the library', async () => {
  const { importRows, local } = device([sample]);
  await importRows([]);
  await importRows([{ ...sample, id: 'new', scrollY: 0, scrolledAt: 1 }]);
  assert.deepEqual(local.data.bookmarks, [sample]);
  const renamed = { ...sample, title: 'New title', updatedAt: 100, scrollY: 1, scrolledAt: 1 };
  await importRows([renamed]);
  assert.deepEqual(local.data.bookmarks, [{ ...sample, title: 'New title', updatedAt: 100 }]);
  const later = { ...sample, url: 'https://example.org/story/2', scrolledAt: 50, scrollY: 900, id: 'new' };
  await importRows([later]);
  await importRows([later]);
  assert.equal(local.data.bookmarks.length, 1);
  assert.equal(local.data.bookmarks[0].id, 'sample');
  assert.equal(local.data.bookmarks[0].title, 'New title');
  assert.equal(local.data.bookmarks[0].scrollY, 900);
  assert.equal(local.data.bookmarks[0].anchor, undefined);
  local.full = true;
  assert.match((await importRows([{ ...sample, id: 'other', url: 'https://other.example/' }])).message, /space/);
  assert.equal(local.data.bookmarks.length, 1);
});

test('sync never reads or writes the sync area before this device opts in or after opting out', async () => {
  const a = device();
  await a.edit([sample]);
  await a.run('syncChanged');
  await a.run('syncNow');
  assert.equal(a.sync.reads + a.sync.writes, 0);
  await a.enable();
  await a.edit([]);
  assert.equal(a.timers.size, 1);
  await a.run('setSync', { enabled: false });
  const reads = a.sync.reads;
  await a.run('syncChanged');
  await a.flush();
  assert.equal(a.sync.reads, reads);
  assert.equal(a.timers.size, 0);
  assert.equal(a.sync.writes, 1);
});

test('two devices exchange new and updated rows without relaying fingerprints or echoing changes', async () => {
  const a = device([sample]);
  const b = device([], a.sync);
  await a.enable();
  assert.doesNotMatch(JSON.stringify(a.sync.data), /private-data|anchor|favIconUrl/);
  await b.run('syncChanged');
  assert.deepEqual(b.local.data.bookmarks, []);
  await b.enable();
  assert.equal(b.local.data.bookmarks[0].title, sample.title);
  await b.edit([{ ...sample, scrolledAt: 3, scrollY: 70 }]);
  await b.edit([{ ...sample, scrolledAt: 4, scrollY: 110 }]);
  assert.equal(b.timers.size, 1);
  await b.flush();
  await a.run('syncChanged');
  assert.equal(a.local.data.bookmarks[0].scrollY, 110);
  assert.equal(a.local.data.bookmarks[0].anchor, undefined);
  await b.run('syncChanged');
  await a.run('syncChanged');
  assert.equal(a.sync.writes, 2);
});

test('an offline deletion survives a failed sync write, beats stale copies and permits a later re-save', async () => {
  const a = device([sample]);
  const b = device([], a.sync);
  await a.enable();
  await b.enable();
  await a.edit([]);
  a.sync.full = true;
  await a.flush();
  assert.match(a.local.data.syncError, /Could not sync/);
  assert.deepEqual(a.local.data.bookmarks, []);
  a.sync.full = false;
  await a.run('syncNow');
  assert.doesNotMatch(JSON.stringify(a.sync.data), /example.org|My book/);
  await b.run('syncChanged');
  assert.deepEqual(b.local.data.bookmarks, []);
  const now = Date.now() + 1;
  await b.edit([{ ...sample, id: 'replacement', savedAt: now, updatedAt: now }]);
  await b.flush();
  await a.run('syncChanged');
  assert.equal(a.local.data.bookmarks[0].id, 'replacement');
});

test('Chrome item, total byte and record count limits leave both libraries intact', async () => {
  for (const limit of ['QUOTA_BYTES_PER_ITEM', 'QUOTA_BYTES', 'MAX_ITEMS']) {
    const a = device([sample]);
    a.sync[limit] = 0;
    await a.enable();
    assert.match(a.local.data.syncError, /limits/);
    assert.equal(a.sync.writes, 0);
    assert.deepEqual(a.local.data.bookmarks, [sample]);
    assert.deepEqual(a.sync.data, {});
  }
});

test('independent saves of the same book converge on newer progress and keep local IDs', async () => {
  const a = device([sample]);
  const b = device([{ ...sample, id: 'other', title: 'Updated', scrollY: 81, scrolledAt: 8 }], a.sync);
  await a.enable();
  await b.enable();
  await a.run('syncChanged');
  await b.run('syncChanged');
  assert.deepEqual(a.local.data.bookmarks.map(b => [b.id, b.title, b.scrollY]), [['sample', 'Updated', 81]]);
  assert.deepEqual(b.local.data.bookmarks.map(b => [b.id, b.title, b.scrollY]), [['other', 'Updated', 81]]);
  assert.equal(a.sync.writes, 2);
  assert.equal(Object.keys(a.sync.data).length, 1);
});

test('equal timestamps and differing metadata settle without endless writes', async () => {
  const a = device([sample]);
  const b = device([{ ...sample, title: 'Reading', progress: 30, chapterTitle: 'Next' }], a.sync);
  await a.enable();
  await b.enable();
  await a.run('syncChanged');
  const settled = a.sync.writes;
  await b.run('syncChanged');
  await a.run('syncChanged');
  assert.equal(a.sync.writes, settled);
  assert.equal(a.local.data.bookmarks[0].title, b.local.data.bookmarks[0].title);
  assert.equal(a.local.data.bookmarks[0].progress, b.local.data.bookmarks[0].progress);
});

test('explicitly importing a deleted backup restores it on both devices', async () => {
  const a = device([sample]);
  const b = device([], a.sync);
  await a.enable();
  await b.enable();
  await a.edit([]);
  await a.flush();
  await b.run('syncChanged');
  assert.equal(b.local.data.bookmarks.length, 0);
  await b.importRows([sample]);
  await b.flush();
  await a.run('syncChanged');
  assert.equal(a.local.data.bookmarks[0].url, sample.url);
  assert.equal(a.local.data.bookmarks[0].scrollY, sample.scrollY);
  assert.equal(b.local.data.bookmarks.length, 1);
});

test('invalid remote rows never replace local bookmarks', async () => {
  const a = device([sample]);
  await a.enable();
  const key = Object.keys(a.sync.data)[0];
  a.sync.data[key] = { ...sample, url: 'javascript:void(0)', updatedAt: 9 };
  await a.run('syncChanged');
  assert.match(a.local.data.syncError, /Sync paused/);
  assert.deepEqual(a.local.data.bookmarks, [sample]);
  a.sync.data[key] = { ...sample, url: 'https://example.org/elsewhere/4', updatedAt: 9 };
  await a.run('syncChanged');
  assert.match(a.local.data.syncError, /Sync paused/);
  assert.deepEqual(a.local.data.bookmarks, [sample]);
});

test('legacy duplicate folders and modern bookmarks remain addressable through sync and import', async () => {
  const legacy = { url: sample.url, fuzzyURL: 'example.org/story/', title: 'First', id: 'first', scrollY: 10 };
  const rows = [legacy, { ...legacy, id: 'second', scrollY: 42 }, sample];
  const a = device(rows);
  const b = device([], a.sync);
  await a.enable();
  await b.enable();
  assert.deepEqual(b.local.data.bookmarks.map(b => b.scrollY), [10, 42, 40]);
  const c = device();
  const backup = c.library.parseBackup(c.library.backup(rows));
  await c.importRows(backup);
  await c.importRows(backup);
  assert.deepEqual(c.local.data.bookmarks.map(b => b.id), ['first', 'second', 'sample']);
  await b.edit(b.local.data.bookmarks.slice(1));
  await b.flush();
  await a.run('syncChanged');
  assert.deepEqual(a.local.data.bookmarks.map(b => b.id), ['second', 'sample']);
});

test('a later scroll on an offline device cannot replace a custom title from another device', async () => {
  const a = device([sample]);
  const b = device([], a.sync);
  await a.enable();
  await b.enable();
  await a.edit([{ ...sample, title: 'My custom title', updatedAt: 10, renamedAt: 10 }]);
  await a.flush();
  await b.edit([{ ...b.local.data.bookmarks[0], scrollY: 725, scrolledAt: 20 }]);
  await b.flush();
  await a.run('syncChanged');
  for (const { local } of [a, b]) {
    assert.equal(local.data.bookmarks[0].title, 'My custom title');
    assert.equal(local.data.bookmarks[0].scrollY, 725);
  }
});

test('page fragment jumps keep one sync record and a delete removes the full page', async () => {
  const row = { ...sample, mode: 'page' };
  const a = device([row]);
  await a.enable();
  await a.edit([{ ...row, url: row.url + '#section', scrolledAt: 3 }]);
  await a.flush();
  assert.equal(Object.keys(a.sync.data).length, 1);
  await a.edit([]);
  await a.flush();
  assert.equal(Object.entries(a.sync.data).filter(([key]) => key.startsWith('bookmarker:')).length, 0);
  assert.ok(a.sync.data['removed:0'][0][1]);
});

test('book folders use the complete origin and path without query strings or fragments', () => {
  const { matchesPage, bookFolder } = vm.runInNewContext(source('bookmarks.js') + '\n({matchesPage, bookFolder})', { URL });
  const row = { ...sample, fuzzyURL: bookFolder(sample.url + '?sort=a/b#c/d') };
  assert.equal(matchesPage(row, 'https://example.org/story/3?c=/news'), true);
  for (const other of ['http://example.org/story/2', 'https://example.org:8080/story/2',
    'https://www.example.org/story/2', 'https://example.org/story/part/2', 'https://example.org/story-two/1']) {
    assert.equal(matchesPage(row, other), false);
  }
});

test('a rename on an upgraded bookmark cannot rewind a newer offline chapter', async () => {
  const row = { id: 'old', url: sample.url, title: 'Original', fuzzyURL: 'example.org/story/', scrollY: 50 };
  const a = device([row]);
  const b = device([], a.sync);
  await a.enable();
  await b.enable();
  await b.edit([{ ...b.local.data.bookmarks[0], url: 'https://example.org/story/2', scrollY: 720, scrolledAt: 10 }]);
  await a.edit([{ ...row, title: 'Edited', renamedAt: 15 }]);
  await a.flush();
  await b.flush();
  await a.run('syncChanged');
  for (const { local } of [a, b]) {
    assert.equal(local.data.bookmarks[0].scrollY, 720);
    assert.equal(local.data.bookmarks[0].title, 'Edited');
  }
});

test('a backup explicitly restored on a fresh device survives the first sync', async () => {
  const a = device([sample]);
  await a.enable();
  await a.edit([]);
  await a.flush();
  const b = device([], a.sync);
  await b.importRows([sample]);
  await b.enable();
  await a.run('syncChanged');
  for (const { local } of [a, b]) assert.equal(local.data.bookmarks[0]?.scrollY, sample.scrollY);
});

test('a raw pre-ID backup keeps separate entries, including matching folders, on repeat imports', async () => {
  const a = device();
  const one = { title: 'Page 1', fuzzyURL: 'example.org/story/', url: sample.url, scrollY: 100 };
  const two = { ...one, url: 'https://example.org/story/2', title: 'Page 2', scrollY: 200 };
  await a.importRows([one, two, one]);
  await a.importRows([one, two, one]);
  assert.deepEqual(a.local.data.bookmarks.map(b => b.scrollY), [100, 200, 100]);
});

test('old backups retain the original www and scheme matching across sync and re-import', async () => {
  const a = device([{ id: 'legacy', url: 'https://www.example.org/story/1', fuzzyURL: 'example.org/story/', title: 'Old book', scrollY: 100 }]);
  const rows = a.library.parseBackup(a.library.backup(a.local.data.bookmarks));
  await a.edit([{ ...a.local.data.bookmarks[0], url: 'http://example.org/story/2', scrolledAt: 20 }]);
  assert.match((await a.importRows(rows)).message, /Imported 0/);
  await a.enable();
  const b = device([], a.sync);
  await b.enable();
  const matches = vm.runInNewContext(source('bookmarks.js') + '\nmatchesPage', { URL });
  assert.equal(matches(b.local.data.bookmarks[0], 'https://www.example.org/story/3'), true);
});

test('sync remains usable after four cycles of saving and clearing 128 entries', async () => {
  const a = device();
  const first = { ...sample, mode: 'page', url: 'https://example.org/0' };
  const stale = device([first], a.sync);
  await a.enable();
  for (let batch = 0; batch < 4; batch++) {
    await a.edit(Array.from({ length: 128 }, (_, i) => ({ ...first, id: 'p'+i, url: 'https://example.org/' + (128 * batch + i) })));
    await a.flush();
    assert.equal(a.local.data.syncError, '');
    await a.edit([]);
    await a.flush();
  }
  await a.edit([sample]);
  await a.flush();
  assert.equal(a.local.data.syncError, '');
  await stale.enable();
  assert.deepEqual(stale.local.data.bookmarks.map(b => b.url), [sample.url]);
  assert.ok(Object.keys(a.sync.data).length < a.sync.MAX_ITEMS);
});
