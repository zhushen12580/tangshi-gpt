import { expect, test } from '@playwright/test';
import presets from '../../src/presets.json' with { type: 'json' };
import { openApp, waitForStep, waitReady } from './helpers';

const INTRO =
  '它只做一件事：根据前面的字，猜下一个字。一个字一个字猜满 24 个（20 个字加 4 个标点），就是一首五言绝句。训练就是让它反复去猜真唐诗、对答案，再把参数往猜对的方向挪一点。';

test('大白话与问号', async ({ page }) => {
  await openApp(page);
  await waitReady(page);
  await expect(page.getByTestId('explain-intro')).toHaveText(INTRO);

  const helps = page.locator('[data-testid^="help-"]:not([data-testid$="-text"])');
  await expect(helps).toHaveCount(18); // 11 个原有的 + 数据集、基线、猜下一个字、轮数、回到最好的一步、主题、藏头
  for (const label of await helps.evaluateAll((els) => els.map((el) => el.getAttribute('aria-label') ?? ''))) {
    expect(label).toMatch(/^说明：/);
    expect(label).not.toContain('查看');
  }

  const baseline = page.getByTestId('help-baseline-text');
  await page.getByTestId('help-baseline').click();
  await expect(baseline).toBeVisible();
  await expect(baseline).toContainText('3605');
  await expect(baseline).toContainText('8.19');
  await page.keyboard.press('Escape');
  await expect(baseline).toBeHidden();

  const constrain = page.getByTestId('help-constrain-text');
  await page.getByTestId('help-constrain').click();
  for (const s of ['硬规则', '不是模型学会的', '关掉它']) await expect(constrain).toContainText(s);
  await page.getByTestId('help-loss-val').click();
  await expect(constrain).toBeHidden();
  const val = page.getByTestId('help-loss-val-text');
  await expect(val).toBeVisible();
  await expect(val).toContainText('模拟考');
  await expect(val).toContainText('184');
});

test('键盘', async ({ page }) => {
  await openApp(page);
  await waitReady(page);
  const btn = page.getByTestId('help-baseline');
  await btn.focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab'); // 键盘聚焦，:focus-visible 才生效
  await expect(btn).toBeFocused();
  expect(await btn.evaluate((el) => getComputedStyle(el).outlineStyle)).not.toBe('none');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('help-baseline-text')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('help-baseline-text')).toBeHidden();
  await expect(btn).toBeFocused();
});

test('当前 loss 的说明随训练更新', async ({ page }) => {
  await openApp(page, '?backend=webgl');
  await waitReady(page);
  const guess = page.getByTestId('loss-current-guess');
  await expect(guess).toHaveText('还没开始训练。');

  const toggle = page.getByTestId('start-toggle');
  await toggle.click();
  await expect(toggle).toHaveText('暂停');
  await page.getByTestId('help-speed').click();
  await expect(page.getByTestId('help-speed-text')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('help-speed-text')).toBeHidden();
  await expect(toggle).toHaveText('暂停');

  await waitForStep(page, 20);
  await toggle.click();
  await expect(toggle).toHaveText('继续', { timeout: 2_000 });
  // 两个元素在同一个函数里更新，一次读出来才不会碰上中间状态
  const [x, text] = await page.evaluate(() =>
    ['loss-current', 'loss-current-guess'].map((id) => document.querySelector(`[data-testid="${id}"]`)!.textContent),
  );
  expect(x).toMatch(/^\d+\.\d{3}$/);
  expect(text).toBe(`现在 ${x} ≈ 在 ${Math.max(1, Math.round(Math.exp(Number(x))))} 个字里瞎蒙。`);
});

test('数字来自数据', async ({ page }) => {
  await page.route('**/data/poems.json', (r) =>
    r.fulfill({ json: { source: 'test', commit: 'test', license: 'MIT', count: 4, poems: presets.map((p) => p.poem) } }),
  );
  await openApp(page);
  await waitReady(page);
  await page.getByTestId('help-baseline').click();
  await expect(page.getByTestId('help-baseline-text')).toContainText('74');
  await expect(page.getByTestId('help-baseline-text')).toContainText('4.30');
  await page.getByTestId('help-loss-val').click();
  await expect(page.getByTestId('help-loss-val-text')).toContainText('1 首诗');
});

test('窄屏', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await openApp(page);
  await waitReady(page);
  await page.getByTestId('help-heatmap').click();
  const card = page.getByTestId('help-heatmap-text');
  await expect(card).toBeVisible();
  const box = (await card.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(375);
  expect(box.y + box.height).toBeLessThanOrEqual(667);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});

test('过拟合提示', async ({ page }) => {
  await openApp(page, '?backend=webgl');
  await waitReady(page);
  const notice = page.getByTestId('overfit-notice');
  await expect(notice).toBeHidden();
  const toggle = page.getByTestId('start-toggle');
  await toggle.click();
  await waitForStep(page, 3);
  await expect(notice).toBeHidden();
  await toggle.click();
  await expect(toggle).toHaveText('继续', { timeout: 60_000 });
  await page.getByTestId('save').click();
  await expect(page.getByTestId('save-status')).toHaveText(/^已保存：第 \d+ 步$/, { timeout: 60_000 });

  // 把存档改成验证 loss 8.2 → 5.5 → 5.7：第 50 步最低，第 100 步回升 0.2
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const request = indexedDB.open('tangshi-gpt', 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction('checkpoints', 'readwrite');
      tx.onabort = () => { db.close(); reject(tx.error); };
      tx.oncomplete = () => { db.close(); resolve(); };
      const store = tx.objectStore('checkpoints');
      const get = store.get('latest');
      get.onsuccess = () => {
        const c = get.result;
        const loss = c.lossHistory as number[];
        store.put({
          ...c,
          step: 100,
          valHistory: [{ step: 0, loss: 8.2 }, { step: 50, loss: 5.5 }, { step: 100, loss: 5.7 }],
          lossHistory: [...loss, ...Array(100 - loss.length).fill(loss.at(-1))],
        }, 'latest');
      };
    };
  }));
  await page.reload();
  await waitReady(page);
  await page.getByTestId('load').click();
  await expect(page.getByTestId('save-status')).toHaveText('已载入：第 100 步', { timeout: 60_000 });
  await expect(notice).toBeVisible();
  await expect(notice).toHaveText(
    '它开始背诗了（过拟合）：验证 loss 从第 50 步的最低点 5.500 回升到 5.700。这时写出来的诗，可能就是训练集里的原文。可以点「回到最好的一步」。',
  );

  page.once('dialog', (dialog) => dialog.accept());
  await page.getByTestId('reset').click();
  await expect(page.getByTestId('step')).toHaveText('0', { timeout: 60_000 });
  await expect(notice).toBeHidden();
});
