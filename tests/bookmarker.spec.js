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
    let pauseChapter = false;
    const paused = Promise.withResolvers();
    const release = Promise.withResolvers();
    const server = http.createServer(async (request, response) => {
      if (pauseChapter && request.url === '/book/one') {
        pauseChapter = false;
        paused.resolve();
        await release.promise;
      }
      response.setHeader('Content-Type', 'text/html');
      response.end('<!doctype html><title>Reading</title><body style="height: 9000px">Text</body>');
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    try {
      await use({
        chapter: `${origin}/book/one`,
        nextChapter: `${origin}/book/two`,
        article: `${origin}/news/article`,
        pauseNextChapter() { pauseChapter = true; },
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
  await page.evaluate(() => new Promise(resolve => {
    addEventListener('scroll', () => resolve(), { once: true });
    scrollTo(0, 800);
  }));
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
