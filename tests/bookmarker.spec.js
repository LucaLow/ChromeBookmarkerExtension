const http = require('node:http');
const path = require('node:path');
const { test: base, expect, chromium } = require('@playwright/test');

const extension = path.resolve(__dirname, '../GoogleUpload');

const test = base.extend({
  context: async ({}, use) => {
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
    });
    try {
      await use(context);
    } finally {
      await context.close();
    }
  },

  site: async ({}, use) => {
    let pausedPath;
    const paused = Promise.withResolvers();
    const release = Promise.withResolvers();
    const server = http.createServer(async (request, response) => {
      if (request.url === pausedPath) {
        pausedPath = undefined;
        paused.resolve();
        await release.promise;
      }
      response.setHeader('Content-Type', 'text/html');
      const image = request.url.endsWith('?illustrated') ? '<img src="/image.png" width="1" height="1">' : '';
      const smooth = request.url.includes('smooth') ? 'smooth' : 'auto';
      response.end(`<!doctype html><title>Reading</title><style>html{scroll-behavior:${smooth}}</style>
        <body style="height: 9000px">Text${image}
        <h2 id="section" style="position:absolute;top:3000px;margin:0">Section</h2></body>`);
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    try {
      await use({
        chapter: `${origin}/book/one`,
        nextChapter: `${origin}/book/two`,
        article: `${origin}/news/article`,
        pauseNextChapter() { pausedPath = '/book/one'; },
        pauseImage() { pausedPath = '/image.png'; },
        paused: paused.promise,
        release: release.resolve,
      });
    } finally {
      release.resolve();
      server.close();
    }
  },

  popup: async ({ context }, use) => {
    const [popup] = context.pages();
    await popup.goto('chrome://extensions');
    const item = popup.locator('extensions-item').filter({ hasText: 'BookMarker' });
    const id = await item.getAttribute('id');
    await popup.goto(`chrome-extension://${id}/popup.html`);
    await use(popup);
  },
});

const bookmarks = popup => popup.evaluate(async () => {
  const { bookmarks = [] } = await chrome.storage.local.get('bookmarks');
  return bookmarks;
});

async function save(popup, page, url, position) {
  await page.goto(url);
  await page.evaluate(y => scrollTo(0, y), position);
  await page.bringToFront();
  await popup.reload();
  await popup.locator('#bookmarks-list li').first().waitFor();
  await popup.locator('#add-bookmark').click();
  await expect.poll(() => bookmarks(popup)).toContainEqual(expect.objectContaining({
    url, scrollY: position,
  }));
}

test('only the tab opened by the popup resumes a slow page', async ({ popup, context, site }) => {
  const page = await context.newPage();
  await save(popup, page, site.article, 200);
  await save(popup, page, site.chapter, 1200);

  site.pauseNextChapter();
  const opened = context.waitForEvent('page');
  await popup.locator(`a[href="${site.chapter}"]`).click();
  await site.paused;
  await page.goto(site.article);
  await page.evaluate(() => scrollTo(0, 600));
  await expect.poll(async () => (await bookmarks(popup))[0].scrollY).toBe(600);
  await expect(page).toHaveURL(site.article);
  await popup.close();

  site.release();
  const resumed = await opened;
  await expect(resumed).toHaveURL(site.chapter);
  await expect.poll(() => resumed.evaluate(() => scrollY)).toBe(1200);
});

test('two bookmarks can finish loading in reverse order', async ({ popup, context, site }) => {
  const page = await context.newPage();
  await save(popup, page, site.article, 500);
  await save(popup, page, site.chapter, 1300);

  site.pauseNextChapter();
  const first = context.waitForEvent('page', tab => tab.url() === site.chapter);
  await popup.locator(`a[href="${site.chapter}"]`).click();
  await site.paused;
  const second = context.waitForEvent('page', tab => tab.url() === site.article);
  await popup.locator(`a[href="${site.article}"]`).click();
  const fast = await second;
  await expect.poll(() => fast.evaluate(() => scrollY)).toBe(500);
  site.release();
  const slow = await first;
  await expect.poll(() => slow.evaluate(() => scrollY)).toBe(1300);
});

test('renaming while reading keeps the latest chapter and position', async ({ popup, context, site }) => {
  const page = await context.newPage();
  await save(popup, page, site.chapter, 300);
  await popup.locator('.context-menu-btn').click();
  await popup.getByRole('button', { name: 'Edit' }).click();
  await popup.locator('.edit-input').fill('My book');

  await page.goto(site.nextChapter);
  await page.evaluate(() => scrollTo(0, 1500));
  await expect.poll(async () => (await bookmarks(popup))[0].scrollY).toBe(1500);
  await popup.locator('.edit-input').press('Enter');
  await expect.poll(() => bookmarks(popup)).toEqual([
    expect.objectContaining({ title: 'My book', url: site.nextChapter, scrollY: 1500 }),
  ]);
});

test('an already open chapter tracks a new bookmark in the same folder', async ({ popup, context, site }) => {
  const sibling = await context.newPage();
  await sibling.goto(site.nextChapter);
  await save(popup, await context.newPage(), site.chapter, 100);
  await sibling.evaluate(() => scrollTo(0, 900));
  await expect.poll(() => bookmarks(popup)).toEqual([
    expect.objectContaining({ url: site.nextChapter, scrollY: 900 }),
  ]);
});

test('navigating away saves the last scroll before the debounce expires', async ({ popup, context, site }) => {
  const page = await context.newPage();
  await save(popup, page, site.chapter, 100);
  await scrollPage(page, 800);
  await page.goto(site.article);
  await expect.poll(async () => (await bookmarks(popup))[0].scrollY).toBe(800);
});

test('the popup shows feedback and the same menu button closes the menu', async ({ popup, context, site }) => {
  await save(popup, await context.newPage(), site.chapter, 100);
  await expect(popup.locator('#notification')).toBeVisible();
  const toggle = popup.locator('.context-menu-btn');
  await toggle.click();
  await expect(popup.getByRole('button', { name: 'Edit' })).toBeVisible();
  await toggle.click();
  await expect(popup.getByRole('button', { name: 'Edit' })).toBeHidden();
});

test('a search miss differs from an empty list after deletion', async ({ popup, context, site }) => {
  await save(popup, await context.newPage(), site.chapter, 100);
  await popup.locator('#search').fill('Other');
  await expect(popup.locator('.empty-state')).toContainText(/no matching bookmarks/i);
  await popup.locator('#search').fill('read');
  await popup.locator('.context-menu-btn').click();
  await popup.getByRole('button', { name: 'Delete' }).click();
  await expect(popup.locator('.empty-state')).toContainText('No bookmarks yet');
  expect(await bookmarks(popup)).toEqual([]);
});

test('Chrome pages that block scroll capture do not create a false bookmark', async ({ popup, context }) => {
  const page = await context.newPage();
  await page.goto('chrome://version');
  await popup.reload();
  await popup.locator('#bookmarks-list li').waitFor();
  await popup.locator('#add-bookmark').click();
  await expect(popup.locator('#notification')).toBeVisible();
  expect(await bookmarks(popup)).toEqual([]);
});

test('a delayed restore does not overwrite newer progress in another tab', async ({ popup, context, site }) => {
  const page = await context.newPage();
  await save(popup, page, site.chapter, 500);
  site.pauseNextChapter();
  const opened = context.waitForEvent('page');
  await popup.locator('.bookmark-item a').click();
  await site.paused;
  await page.goto(site.nextChapter);
  await page.evaluate(() => scrollTo(0, 1900));
  await expect.poll(async () => (await bookmarks(popup))[0].scrollY).toBe(1900);

  site.release();
  const resumed = await opened;
  await expect.poll(() => resumed.evaluate(() => scrollY)).toBe(500);
  await resumed.goto(site.article);
  await popup.reload();
  await popup.locator('.bookmark-item').waitFor();
  expect((await bookmarks(popup))[0]).toMatchObject({ url: site.nextChapter, scrollY: 1900 });
});

test('an existing bookmark resumes once and keeps tracking after restore', async ({ popup, context, site }) => {
  const url = `${site.chapter}?edition=2#part`;
  const bookmark = {
    url, title: 'Saved book', scrollY: 440, fuzzyURL: `${new URL(url).host}/book/`,
  };
  await popup.evaluate(b => chrome.storage.local.set({ bookmarks: [b] }), bookmark);
  await popup.reload();
  const opened = context.waitForEvent('page');
  await popup.getByRole('link', { name: 'Saved book' }).click();
  const resumed = await opened;
  await expect.poll(() => resumed.evaluate(() => scrollY)).toBe(440);
  await resumed.evaluate(() => scrollTo(0, 850));
  await expect.poll(async () => (await bookmarks(popup))[0].scrollY).toBe(850);
  await resumed.goto(site.article);
  await resumed.goto(url);
  await resumed.evaluate(() => scrollTo(0, 620));
  await expect.poll(async () => (await bookmarks(popup))[0].scrollY).toBe(620);
  await popup.getByRole('button', { name: 'Clear All' }).click();
  await expect(popup.locator('.empty-state')).toBeVisible();
  expect(await bookmarks(popup)).toEqual([]);
});

async function scrollPage(page, y) {
  await page.evaluate(y => new Promise(resolve => {
    addEventListener('scroll', () => resolve(), { once: true });
    scrollTo(0, y);
  }), y);
}

test('an older window cannot rewind a later save on page exit', async ({ popup, context, site }) => {
  const first = await context.newPage();
  await save(popup, first, site.chapter, 100);
  const opened = context.waitForEvent('page');
  await popup.evaluate(url => chrome.windows.create({ url }), site.nextChapter);
  const second = await opened;
  await second.waitForLoadState();

  await scrollPage(first, 810);
  await scrollPage(second, 1520);
  await second.goto(site.article);
  await expect.poll(async () => (await bookmarks(popup))[0].scrollY).toBe(1520);
  await first.waitForTimeout(650);
  expect((await bookmarks(popup))[0]).toMatchObject({ url: site.nextChapter, scrollY: 1520 });

  await scrollPage(first, 250);
  await expect.poll(async () => (await bookmarks(popup))[0]).toMatchObject({
    url: site.chapter, scrollY: 250,
  });
});

test('resume includes an active chapter scroll before its timer fires', async ({ popup, context, site }) => {
  const page = await context.newPage();
  await save(popup, page, site.chapter, 100);
  await page.goto(site.nextChapter);
  await popup.reload();
  await popup.locator('.bookmark-item a').waitFor();

  await scrollPage(page, 1650);
  const opened = context.waitForEvent('page');
  await popup.locator('.bookmark-item a').evaluate(link => link.click());
  const resumed = await opened;
  await expect(resumed).toHaveURL(site.nextChapter);
  await expect.poll(() => resumed.evaluate(() => scrollY)).toBe(1650);
});

for (const timing of ['before', 'after']) {
  test(`a reader's wheel input wins when load completes ${timing} the save`, async ({ popup, context, site }) => {
    const url = site.chapter + '?illustrated';
    await save(popup, await context.newPage(), url, 510);
    site.pauseImage();
    const opened = context.waitForEvent('page');
    await popup.getByRole('link', { name: 'Reading' }).click();
    const resumed = await opened;
    await site.paused;
    await resumed.waitForLoadState('domcontentloaded');
    await resumed.mouse.wheel(0, 1800);
    await resumed.waitForFunction(() => scrollY > 1000);
    const position = await resumed.evaluate(() => scrollY);
    if (timing === 'after') {
      await expect.poll(async () => (await bookmarks(popup))[0].scrollY).toBe(position);
    }
    site.release();
    await resumed.waitForLoadState();
    await expect.poll(async () => (await bookmarks(popup))[0].scrollY).toBe(position);
    await expect.poll(() => popup.evaluate(async () => {
      const session = await chrome.storage.session.get();
      return Object.values(session).some(entry => 'scrollY' in entry);
    })).toBe(false);
    expect(await resumed.evaluate(() => scrollY)).toBe(position);
  });
}

test('an action on a saved row targets that row even with duplicate folders', async ({ popup, site }) => {
  const fuzzyURL = new URL(site.chapter).host + '/book/';
  const entries = [
    { title: 'First', url: site.chapter, scrollY: 100, fuzzyURL },
    { title: 'Second', url: site.nextChapter, scrollY: 200, fuzzyURL },
  ];
  await popup.evaluate(bookmarks => chrome.storage.local.set({ bookmarks }), entries);
  await popup.reload();
  await popup.getByRole('button', { name: 'Actions for Second' }).click();
  await popup.getByRole('button', { name: 'Delete' }).click();
  await expect(popup.getByRole('link')).toHaveCount(1);
  await expect(popup.getByRole('link')).toHaveText('First');
});

test('a stale popup cannot delete a replacement bookmark', async ({ popup, context, site }) => {
  const page = await context.newPage();
  await save(popup, page, site.chapter, 100);
  const other = await context.newPage();
  await other.goto(popup.url());
  await other.locator('.context-menu-btn').click();
  await other.getByRole('button', { name: 'Delete' }).click();
  await other.locator('.empty-state').waitFor();
  await save(other, page, site.nextChapter, 400);
  await popup.locator('.context-menu-btn').click();
  await popup.getByRole('button', { name: 'Delete' }).click();
  await expect(popup.getByRole('link')).toHaveAttribute('href', site.nextChapter);
  expect((await bookmarks(other))[0]).toMatchObject({ url: site.nextChapter, scrollY: 400 });
});

test('a click without scrolling while a page loads still restores the bookmark', async ({ popup, context, site }) => {
  await save(popup, await context.newPage(), site.chapter + '?illustrated', 710);
  site.pauseImage();
  const opened = context.waitForEvent('page');
  await popup.getByRole('link', { name: 'Reading' }).click();
  const resumed = await opened;
  await site.paused;
  await resumed.waitForLoadState('domcontentloaded');
  await resumed.mouse.click(100, 100);
  site.release();
  await resumed.waitForLoadState();
  await expect.poll(() => resumed.evaluate(() => scrollY)).toBe(710);
});

test('legacy page and folder bookmarks at the same URL stay independent', async ({ popup, context, site }) => {
  const first = { title: 'First', url: site.chapter, scrollY: 330 };
  const second = {
    title: 'Second', url: site.chapter, scrollY: 1190, fuzzyURL: new URL(site.chapter).host + '/book/',
  };
  await popup.evaluate(bookmarks => chrome.storage.local.set({ bookmarks }), [first, second]);
  await popup.reload();
  const firstTab = context.waitForEvent('page');
  await popup.getByRole('link', { name: 'First' }).click();
  const exact = await firstTab;
  await expect.poll(() => exact.evaluate(() => scrollY)).toBe(330);
  await scrollPage(exact, 650);
  await expect.poll(() => bookmarks(popup)).toMatchObject([{ ...first, scrollY: 650 }, second]);
  await exact.reload();
  await expect.poll(() => exact.evaluate(() => scrollY)).toBe(650);
  await scrollPage(exact, 1260);
  await expect.poll(() => bookmarks(popup)).toMatchObject([{ ...first, scrollY: 1260 }, second]);
  await exact.close();

  const opened = context.waitForEvent('page');
  await popup.getByRole('link', { name: 'Second' }).click();
  const resumed = await opened;
  await expect.poll(() => resumed.evaluate(() => scrollY)).toBe(1190);
  await resumed.goto(site.nextChapter);
  await scrollPage(resumed, 1750);
  await expect.poll(() => bookmarks(popup)).toMatchObject([
    { ...first, scrollY: 1260 }, { title: 'Second', url: site.nextChapter, scrollY: 1750 },
  ]);

  await popup.getByRole('button', { name: 'Actions for Second' }).click();
  await popup.getByRole('button', { name: 'Edit' }).click();
  await popup.getByRole('textbox', { name: 'Bookmark title' }).fill('Folder');
  await popup.getByRole('textbox', { name: 'Bookmark title' }).press('Enter');
  await popup.getByRole('button', { name: 'Actions for Folder' }).click();
  await popup.getByRole('button', { name: 'Delete' }).click();
  await expect.poll(() => bookmarks(popup)).toMatchObject([{ ...first, scrollY: 1260 }]);
});

test('a resumed folder keeps its progress across client-side chapters with legacy bookmarks', async ({ popup, context, site }) => {
  const exact = { title: 'Legacy page', url: site.chapter, scrollY: 330 };
  const folder = {
    title: 'Book', url: site.nextChapter, scrollY: 1190, fuzzyURL: new URL(site.chapter).host + '/book/',
  };
  await popup.evaluate(bookmarks => chrome.storage.local.set({ bookmarks }), [exact, folder]);
  await popup.reload();
  const openBook = async () => {
    const opened = context.waitForEvent('page');
    await popup.getByRole('link', { name: 'Book', exact: true }).click();
    return opened;
  };

  const page = await openBook();
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(1190);
  await page.evaluate(url => history.pushState({}, '', url), site.chapter);
  await scrollPage(page, 2940);
  await expect.poll(() => bookmarks(popup)).toMatchObject([
    exact, { ...folder, url: site.chapter, scrollY: 2940 },
  ]);

  const reopened = await openBook();
  await expect(reopened).toHaveURL(site.chapter);
  await expect.poll(() => reopened.evaluate(() => scrollY)).toBe(2940);
  await reopened.goto(site.nextChapter);
  await scrollPage(reopened, 1750);
  await expect.poll(() => bookmarks(popup)).toMatchObject([exact, { ...folder, scrollY: 1750 }]);
  await reopened.evaluate(url => history.pushState({}, '', url), site.chapter);
  await scrollPage(reopened, 2260);
  await expect.poll(() => bookmarks(popup)).toMatchObject([
    exact, { ...folder, url: site.chapter, scrollY: 2260 },
  ]);
});

test('a client-side route change saves progress on both bookmarks', async ({ popup, context, site }) => {
  const page = await context.newPage();
  await save(popup, page, site.article, 120);
  await save(popup, page, site.chapter, 770);
  await scrollPage(page, 1450);
  await page.evaluate(url => history.pushState({}, '', url), site.article);
  await scrollPage(page, 1800);
  await expect.poll(() => bookmarks(popup)).toMatchObject([
    { url: site.article, scrollY: 1800 }, { url: site.chapter, scrollY: 1450 },
  ]);
});

test('automatic scroll restoration on reload does not rewind a newer chapter', async ({ popup, context, site }) => {
  const older = await context.newPage();
  await save(popup, older, site.chapter, 800);
  const newer = await context.newPage();
  await newer.goto(site.nextChapter);
  await scrollPage(newer, 1900);
  await expect.poll(async () => (await bookmarks(popup))[0].scrollY).toBe(1900);
  await older.bringToFront();
  await older.reload();
  await expect.poll(() => older.evaluate(() => scrollY)).toBe(800);
  await older.waitForTimeout(650);
  expect((await bookmarks(popup))[0]).toMatchObject({ url: site.nextChapter, scrollY: 1900 });
});

test('Back within a document preserves the latest chapter until the reader scrolls', async ({ popup, context, site }) => {
  const first = await context.newPage();
  await save(popup, first, site.chapter, 1100);
  await first.evaluate(url => history.pushState({}, '', url), site.article);
  await scrollPage(first, 1800);
  const second = await context.newPage();
  await second.goto(site.nextChapter);
  await scrollPage(second, 3200);
  await expect.poll(async () => (await bookmarks(popup))[0].scrollY).toBe(3200);

  await first.bringToFront();
  await first.goBack({ waitUntil: 'commit' });
  await expect.poll(() => first.evaluate(() => scrollY)).toBe(1100);
  await first.waitForTimeout(650);
  expect((await bookmarks(popup))[0]).toMatchObject({ url: site.nextChapter, scrollY: 3200 });
  await first.mouse.wheel(0, 500);
  await expect.poll(async () => (await bookmarks(popup))[0]).toMatchObject({
    url: site.chapter, scrollY: 1600,
  });
});

test('a full storage area still allows deleting individual older bookmarks', async ({ popup, site }) => {
  await popup.evaluate(async ([first, second]) => {
    const bookmarks = [
      { url: first, title: 'First', scrollY: 500 },
      { url: second, title: 'Second', scrollY: 770 },
    ];
    await chrome.storage.local.set({ bookmarks });
    const room = chrome.storage.local.QUOTA_BYTES - await chrome.storage.local.getBytesInUse();
    await chrome.storage.local.set({ padding: 'x'.repeat(room - 32) });
  }, [site.chapter, site.nextChapter]);
  await popup.reload();
  await expect(popup.getByRole('link')).toHaveCount(2);
  await popup.getByRole('button', { name: 'Actions for Second' }).click();
  await popup.getByRole('button', { name: 'Delete' }).click();
  await expect.poll(() => bookmarks(popup)).toMatchObject([{ title: 'First', scrollY: 500 }]);
});

test('following a table of contents link saves the new section for resume', async ({ popup, context, site }) => {
  const page = await context.newPage();
  await save(popup, page, site.chapter, 450);
  await page.evaluate(() => {
    document.body.insertAdjacentHTML('beforeend', `
      <a href="#chapter" style="position:fixed;top:10px">Jump to chapter</a>
      <h2 id="chapter" style="position:absolute;top:3000px;margin:0">Chapter</h2>
    `);
  });
  await page.getByRole('link', { name: 'Jump to chapter' }).click();
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(3000);
  await expect.poll(async () => (await bookmarks(popup))[0]).toMatchObject({
    url: site.chapter + '#chapter', scrollY: 3000,
  });
  const opened = context.waitForEvent('page');
  await popup.getByRole('link', { name: 'Reading' }).click();
  const resumed = await opened;
  await expect(resumed).toHaveURL(site.chapter + '#chapter');
  await expect.poll(() => resumed.evaluate(() => scrollY)).toBe(3000);
});

test('following a section link before load saves and reopens that section', async ({ popup, context, site }) => {
  const url = site.chapter + '?illustrated';
  await save(popup, await context.newPage(), url, 455);
  site.pauseImage();
  const opened = context.waitForEvent('page');
  await popup.getByRole('link', { name: 'Reading' }).click();
  const resumed = await opened;
  await site.paused;
  await resumed.waitForLoadState('domcontentloaded');
  await resumed.evaluate(() => {
    document.body.insertAdjacentHTML('afterbegin', '<a href="#section">Jump to section</a>');
  });
  await resumed.getByRole('link', { name: 'Jump to section' }).click({ noWaitAfter: true });
  await resumed.waitForFunction(() => scrollY === 3000);
  site.release();
  await resumed.waitForLoadState();
  await expect.poll(async () => (await bookmarks(popup))[0]).toMatchObject({
    url: url + '#section', scrollY: 3000,
  });
  const reopened = context.waitForEvent('page');
  await popup.getByRole('link', { name: 'Reading' }).click();
  const page = await reopened;
  await expect(page).toHaveURL(url + '#section');
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(3000);
});

test('a chapter button can scroll a resumed section without changing the URL', async ({ popup, context, site }) => {
  const url = site.chapter + '#section';
  await save(popup, await context.newPage(), url, 3910);
  const opened = context.waitForEvent('page');
  await popup.getByRole('link', { name: 'Reading' }).click();
  const resumed = await opened;
  await resumed.waitForFunction(() => scrollY === 3910);
  await resumed.evaluate(() => {
    document.body.insertAdjacentHTML('beforeend', `
      <button style="position:fixed;top:10px"><span>Next chapter</span></button>
      <h2 id="next" style="position:absolute;top:6000px;margin:0">Next</h2>
    `);
    document.querySelector('button').onclick = () => document.getElementById('next').scrollIntoView();
  });
  await resumed.getByRole('button', { name: 'Next chapter' }).click();
  await resumed.waitForFunction(() => scrollY === 6000);
  await expect.poll(async () => (await bookmarks(popup))[0]).toMatchObject({ url, scrollY: 6000 });
});

test('smooth Back and Forward leave newer reading progress intact', async ({ popup, context, site }) => {
  const first = await context.newPage();
  await save(popup, first, site.chapter, 1100);
  await first.evaluate(() => history.pushState({}, '', '?part=2'));
  await scrollPage(first, 1800);
  const second = await context.newPage();
  await second.goto(site.nextChapter);
  await scrollPage(second, 3200);
  await expect.poll(async () => (await bookmarks(popup))[0].scrollY).toBe(3200);

  await first.bringToFront();
  await first.addStyleTag({ content: 'html { scroll-behavior: smooth }' });
  for (const [direction, offset] of [['goBack', 1100], ['goForward', 1800]]) {
    await first[direction]({ waitUntil: 'commit' });
    await expect.poll(() => first.evaluate(() => scrollY)).toBe(offset);
    await first.waitForTimeout(650);
    expect((await bookmarks(popup))[0]).toMatchObject({ url: site.nextChapter, scrollY: 3200 });
  }
  await first.mouse.wheel(0, 500);
  await expect.poll(async () => (await bookmarks(popup))[0].scrollY).toBe(2300);
});

for (const style of ['instant', 'smooth']) {
  test(`a real fragment with ${style} scrolling cannot overwrite progress on load or reload`, async ({ popup, context, site }) => {
    const url = `${site.chapter}/${style}?illustrated#section`;
    const other = `${site.chapter}/sibling`;
    const record = {
      title: 'Saved section', url, scrollY: 3910, fuzzyURL: new URL(url).host + '/book/one/',
    };
    await popup.evaluate(b => chrome.storage.local.set({ bookmarks: [b] }), record);
    await popup.reload();
    site.pauseImage();
    const opened = context.waitForEvent('page');
    await popup.getByRole('link', { name: 'Saved section' }).click();
    const resumed = await opened;
    await site.paused;
    await resumed.waitForFunction(() => scrollY > 500);
    if (style === 'smooth') {
      await resumed.mouse.click(500, 250);
      await resumed.waitForFunction(() => scrollY > 2000);
    }
    site.release();
    await resumed.waitForLoadState();
    await resumed.waitForTimeout(1200);
    expect(await resumed.evaluate(() => scrollY)).toBe(3910);
    expect((await bookmarks(popup))[0]).toMatchObject(record);

    const sibling = await context.newPage();
    await sibling.goto(other);
    await scrollPage(sibling, 2200);
    await expect.poll(async () => (await bookmarks(popup))[0].scrollY).toBe(2200);
    await resumed.bringToFront();
    await resumed.reload();
    await resumed.waitForTimeout(1500);
    expect((await bookmarks(popup))[0]).toMatchObject({ url: other, scrollY: 2200 });
    const start = await resumed.evaluate(() => scrollY);
    await resumed.mouse.wheel(0, 500);
    await expect.poll(async () => (await bookmarks(popup))[0]).toMatchObject({ url, scrollY: start + 500 });
  });
}
