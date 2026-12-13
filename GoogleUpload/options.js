const recovery = document.querySelector('#text-recovery');
const sync = document.querySelector('#sync-enabled');
const syncNow = document.querySelector('#sync-now');
const syncStatus = document.querySelector('#sync-status');
const progress = document.querySelector('#status');
const exportButton = document.querySelector('#export-bookmarks');
const importButton = document.querySelector('#import-bookmarks');
const fileInput = document.querySelector('#import-file');

async function refresh() {
  const { textRecovery, syncEnabled, syncError, lastSyncAt, bookmarks = [] } =
    await chrome.storage.local.get(['textRecovery', 'syncEnabled', 'syncError', 'lastSyncAt', 'bookmarks']);
  recovery.checked = textRecovery === true;
  sync.checked = syncEnabled === true;
  document.querySelector('#sync-actions').hidden = !sync.checked;
  syncStatus.classList.toggle('error', Boolean(syncError));
  syncStatus.textContent = syncError || (lastSyncAt
    ? 'Last checked ' + new Date(lastSyncAt).toLocaleString()
    : 'Waiting for Chrome Sync…');
  document.querySelector('#count').textContent = bookmarks.length === 1
    ? '1 bookmark on this device'
    : bookmarks.length + ' bookmarks on this device';
}

async function run(action) {
  const controls = document.querySelectorAll('button, input');
  for (const control of controls) control.disabled = true;
  progress.textContent = '';
  try {
    const result = await action();
    progress.textContent = result?.message || '';
  } catch {
    progress.textContent = 'Could not complete that action. Try again.';
  }
  try {
    await refresh();
    for (const control of controls) control.disabled = false;
  } catch {
    progress.textContent = 'Could not read settings. Reload this page and try again.';
  }
}

recovery.addEventListener('change', () => run(() =>
  chrome.runtime.sendMessage({ type: 'setTextRecovery', enabled: recovery.checked })));
sync.addEventListener('change', () => run(() =>
  chrome.runtime.sendMessage({ type: 'setSync', enabled: sync.checked })));
syncNow.addEventListener('click', () => run(() =>
  chrome.runtime.sendMessage({ type: 'syncNow' })));

exportButton.addEventListener('click', () => run(async () => {
  const { bookmarks = [] } = await chrome.storage.local.get('bookmarks');
  let text;
  try {
    text = library.backup(bookmarks);
  } catch {
    return { message: 'Could not export every bookmark. Check for unsupported addresses or oversized entries.' };
  }
  const link = document.createElement('a');
  link.download = 'BookMarker-' + new Date().toISOString().slice(0, 10) + '.json';
  link.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  return { message: 'Backup prepared. Check your downloads for the JSON file.' };
}));

importButton.addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', () => {
  const file = fileInput.files[0];
  if (!file) return;
  fileInput.value = '';
  run(async () => {
    if (file.size > library.maxFileBytes) return { message: 'Choose a backup no larger than 10 MB.' };
    let bookmarks;
    try {
      bookmarks = library.parseBackup(await file.text());
    } catch {
      return { message: 'Choose a valid BookMarker JSON backup. No bookmarks were changed.' };
    }
    return chrome.runtime.sendMessage({ type: 'importBookmarks', bookmarks });
  });
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local') refresh().catch(() => {
    progress.textContent = 'Could not read settings. Reload this page and try again.';
  });
});
run(() => {});
