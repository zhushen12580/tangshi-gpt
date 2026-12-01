import { expect, test, type Page } from '@playwright/test';
import { num, openApp, waitForStep, waitReady } from './helpers';

/** 存储里的存档身份和步数；整份存档约 13 MB，不传回 Node */
function latest(p: Page): Promise<{ id?: string; savedAt: number; step: number } | null> {
  return p.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open('tangshi-gpt', 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const get = db.transaction('checkpoints', 'readonly').objectStore('checkpoints').get('latest');
      get.onerror = () => { db.close(); reject(get.error); };
      get.onsuccess = () => {
        db.close();
        const c = get.result;
        resolve(c ? { id: c.id, savedAt: c.savedAt, step: c.step } : null);
      };
    };
  }));
}

test('保存、刷新、载入、继续', async ({ page }) => {
  await openApp(page, '?backend=webgl');
  await waitReady(page);
  const toggle = page.getByTestId('start-toggle');
  const status = page.getByTestId('save-status');
  const save = page.getByTestId('save');
  await expect(save).toBeEnabled();
  await toggle.click();
  await waitForStep(page, 100);
  // 此刻通常正在做第 100 步的里程碑（验证、写诗、热力图）；按钮和步数都要从点击起 2 秒内停下
  const clickedAt = Date.now();
  await toggle.click();
  await expect(toggle).toHaveText('继续', { timeout: 2_000 });
  expect(Date.now() - clickedAt).toBeLessThanOrEqual(2_000);
  await page.waitForTimeout(Math.max(0, clickedAt + 2_000 - Date.now()));
  const step = await num(page, 'step');
  await page.waitForTimeout(2_000);
  await expect(page.getByTestId('step')).toHaveText(String(step));

  await save.click();
  await expect(status).toHaveText(`已保存：第 ${step} 步`, { timeout: 60_000 });
  await page.reload();
  await waitReady(page);
  await expect(status).toContainText(`发现存档：第 ${step} 步`);
  const load = page.getByTestId('load');
  const ignore = page.getByTestId('ignore-save');
  await expect(load).toBeEnabled();
  await expect(ignore).toBeVisible();
  await ignore.click();
  await expect(ignore).toBeHidden();
  await expect(status).toHaveText('');
  await load.click();
  await expect(page.getByTestId('step')).toHaveText(String(step), { timeout: 60_000 });
  await expect(page.getByTestId('loss-empty')).toBeHidden();
  await expect.poll(() => page.getByTestId('loss-chart').evaluate((canvas: HTMLCanvasElement) =>
    canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data.some(value => value !== 0),
  )).toBe(true);
  expect(await page.getByTestId('sample-item').count()).toBeGreaterThanOrEqual(3);
  await expect(toggle).toHaveText('继续');
  await toggle.click();
  await waitForStep(page, step + 10);
  await toggle.click();
  await expect(toggle).toHaveText('继续', { timeout: 60_000 });
  expect(await num(page, 'loss-current')).toBeLessThanOrEqual(await num(page, 'loss-initial') * 0.85);

  page.once('dialog', dialog => dialog.accept());
  await page.getByTestId('delete-save').click();
  await expect(status).toHaveText('存档已删除');
  await expect(load).toBeDisabled();
  await page.reload();
  await waitReady(page);
  await expect(status).toHaveText('');
});

test('训练前保存的存档：载入后继续会写出第 0 步的诗，且只写一次', async ({ page }) => {
  await openApp(page, '?backend=webgl');
  await waitReady(page);
  const status = page.getByTestId('save-status');
  await page.getByTestId('save').click();
  await expect(status).toHaveText('已保存：第 0 步', { timeout: 60_000 });
  await page.reload();
  await waitReady(page);
  await page.getByTestId('load').click();
  await expect(status).toHaveText('已载入：第 0 步', { timeout: 60_000 });
  const toggle = page.getByTestId('start-toggle');
  await expect(toggle).toHaveText('继续');
  await toggle.click();
  const zero = page.getByTestId('sample-item')
    .filter({ has: page.locator('.sample-meta', { hasText: /^第 0 步 · 验证 loss \d+\.\d{3} · 自动/ }) });
  await expect(zero).toHaveCount(1, { timeout: 60_000 });
  await waitForStep(page, 1, 120_000);
  await toggle.click();
  await expect(toggle).toHaveText('继续', { timeout: 2_000 });
  await expect(zero).toHaveCount(1);
  await expect(page.getByTestId('loss-val')).toHaveText(/^\d+\.\d{3}$/);
});

test('IndexedDB 不可用时训练继续', async ({ page }) => {
  const errors: Error[] = [];
  page.on('pageerror', error => errors.push(error));
  await page.addInitScript(() => {
    Reflect.deleteProperty(window, 'indexedDB');
    Object.defineProperty(window, 'indexedDB', { value: undefined, configurable: true });
  });
  await openApp(page, '?backend=webgl');
  await waitReady(page);
  const save = page.getByTestId('save');
  await expect(save).toBeEnabled();
  await page.getByTestId('start-toggle').click();
  await waitForStep(page, 3);
  await save.click();
  await expect(page.getByTestId('save-status')).toHaveText('无法保存：此浏览器不支持本地存储', { timeout: 60_000 });
  await waitForStep(page, (await num(page, 'step')) + 1);
  expect(errors).toEqual([]);
});

test('不兼容的存档只能删除', async ({ page }) => {
  await openApp(page, '?backend=webgl');
  await waitReady(page);
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const request = indexedDB.open('tangshi-gpt', 1);
    request.onerror = () => reject(request.error);
    request.onupgradeneeded = () => request.result.createObjectStore('checkpoints');
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction('checkpoints', 'readwrite');
      tx.onabort = () => { db.close(); reject(tx.error); };
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.objectStore('checkpoints').put({
        version: 1, vocabHash: '00000000', config: {}, step: 5, weights: {}, optimizer: [],
        lossHistory: [], valHistory: [], samples: [], elapsedMs: 0, savedAt: Date.now(),
      }, 'latest');
    };
  }));
  await page.reload();
  await waitReady(page);
  const status = page.getByTestId('save-status');
  await expect(status).toHaveText('存档与当前数据集或模型不兼容');
  await expect(page.getByTestId('load')).toBeDisabled();
  await expect(page.getByTestId('save')).toBeDisabled();
  const remove = page.getByTestId('delete-save');
  await expect(remove).toBeEnabled();
  page.once('dialog', dialog => dialog.accept());
  await remove.click();
  await expect(status).toHaveText('存档已删除');
  await page.reload();
  await waitReady(page);
  await expect(status).toHaveText('');
});

test('确认删除后马上重新打开页面，主线程正忙也不会让存档回来', async ({ page }) => {
  await openApp(page, '?backend=webgl');
  await waitReady(page);
  const status = page.getByTestId('save-status');
  await page.getByTestId('save').click();
  await expect(status).toHaveText('已保存：第 0 步', { timeout: 60_000 });
  await page.reload();
  await waitReady(page);
  await expect(status).toHaveText(/^发现存档：第 0 步/);
  // 确认删除后主线程被占住 800 ms（机器忙、热力图在算），这期间重新打开首页：新页面先提交，
  // IndexedDB 的回调还没轮到，以前删除请求根本没发出去，存档又回来了（verify 发现 F-3951d65ec84e）
  await page.evaluate(() => setTimeout(() => {
    window.confirm = () => true;
    document.querySelector<HTMLButtonElement>('[data-testid="delete-save"]')!.click();
    const t = performance.now();
    while (performance.now() - t < 800);
  }, 50));
  await page.waitForTimeout(60);
  await openApp(page, '?backend=webgl');
  await waitReady(page);
  await expect(status).toHaveText('');
  await expect(page.getByTestId('load')).toBeDisabled();
  await page.reload();
  await waitReady(page);
  await expect(status).toHaveText('');
});

test('两个标签页在同一毫秒保存，确认删除旧档时保留新档', async ({ page, context }) => {
  await context.addInitScript(() => { Date.now = () => 123; });
  await openApp(page, '?backend=webgl');
  await waitReady(page);
  const status = page.getByTestId('save-status');
  await page.getByTestId('save').click();
  await expect(status).toHaveText('已保存：第 0 步', { timeout: 60_000 });

  const otherTab = await context.newPage();
  await openApp(otherTab, '?backend=webgl');
  await waitReady(otherTab);
  await otherTab.getByTestId('save').click();
  await expect(otherTab.getByTestId('save-status')).toHaveText('已保存：第 0 步', { timeout: 60_000 });
  await otherTab.close();

  page.once('dialog', dialog => dialog.accept());
  await page.getByTestId('delete-save').click();
  await expect(status).toHaveText('没有删除：别的页面刚存了新存档，刷新后可以看到');
  await page.reload();
  await waitReady(page);
  await expect(status).toHaveText(/^发现存档：第 0 步/);
});

test('补删时另一个标签页在同一毫秒存了新档：新档留着，刷新后能载入', async ({ page, context }) => {
  await context.addInitScript(() => { Date.now = () => 123; });
  await openApp(page, '?backend=webgl');
  await waitReady(page);
  const status = page.getByTestId('save-status');
  await page.getByTestId('save').click();
  await expect(status).toHaveText('已保存：第 0 步', { timeout: 60_000 });
  const old = (await latest(page))!;

  // B 要在写删除记号之前打开，不然它启动时就会自己去补删
  const other = await context.newPage();
  await openApp(other, '?backend=webgl');
  await waitReady(other);
  // 确认删除了旧档但没删完：记号还在（身份规则和 src/checkpoint.ts 一致）
  await page.evaluate(marker => localStorage.setItem('tangshi-gpt:deleted', marker), old.id ?? String(old.savedAt));
  await other.getByTestId('save').click();
  await expect(other.getByTestId('save-status')).toHaveText('已保存：第 0 步', { timeout: 60_000 });
  const fresh = (await latest(other))!;
  expect(fresh.savedAt).toBe(123);
  await other.close();

  await page.reload();
  await waitReady(page);
  await expect(status).toHaveText(/^发现存档：第 0 步/);
  await expect(page.getByTestId('load')).toBeEnabled();
  expect(await latest(page)).toEqual(fresh);
});
