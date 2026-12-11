import { expect, test, type Page } from '@playwright/test';
import { holdDataset, num, openApp, waitForStep, waitReady } from './helpers';

/** 两张同样大小的截图里，有至少 3 个通道值相差超过 min 的行号 */
const changedRows = (page: Page, a: Buffer, b: Buffer, min: number) => page.evaluate(async ([a, b, min]) => {
  const pixels = async (png: string) => {
    const img = new Image();
    img.src = `data:image/png;base64,${png}`;
    await img.decode();
    const g = new OffscreenCanvas(img.width, img.height).getContext('2d')!;
    g.drawImage(img, 0, 0);
    return g.getImageData(0, 0, img.width, img.height);
  };
  const [x, y] = [await pixels(a), await pixels(b)];
  const rows: number[] = [];
  for (let r = 0; r < x.height; r++) {
    let n = 0;
    for (let i = r * x.width * 4; i < (r + 1) * x.width * 4; i++) if (Math.abs(x.data[i] - y.data[i]) > min) n++;
    if (n >= 3) rows.push(r);
  }
  return rows;
}, [a.toString('base64'), b.toString('base64'), min] as const);

test('首屏不加载视频', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('explainer.mp4')) requests.push(request.url());
  });
  await openApp(page);
  await waitReady(page);
  expect(requests).toEqual([]);
});

test('打开、播放、关闭', async ({ page }) => {
  await openApp(page);
  const open = page.getByTestId('explainer-open');
  const dialog = page.getByTestId('explainer-dialog');
  const video = page.getByTestId('explainer-video');
  await expect(open).toHaveText('1 分钟看懂原理');
  await open.click();
  await expect(dialog).toBeVisible();
  await expect(video).toHaveJSProperty('controls', true);
  await expect(video).toHaveJSProperty('muted', false);
  await expect(video).not.toHaveAttribute('autoplay');
  await page.waitForTimeout(2_000);
  await expect(video).toHaveJSProperty('paused', true);
  await video.evaluate((el: HTMLVideoElement) => el.play());
  await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.currentTime), { timeout: 10_000 })
    .toBeGreaterThan(1);
  const duration = await video.evaluate((el: HTMLVideoElement) => el.duration);
  expect(duration).toBeGreaterThanOrEqual(60);
  expect(duration).toBeLessThanOrEqual(90);
  const hasNarration = await video.evaluate(async (el: HTMLVideoElement) => {
    const mp4 = await (await fetch(el.currentSrc)).arrayBuffer();
    const audio = await new OfflineAudioContext(1, 1, 24_000).decodeAudioData(mp4);
    return audio.getChannelData(0).subarray(0, 72_000).some((sample) => Math.abs(sample) > 0.01);
  });
  expect(hasNarration).toBe(true);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(video).toHaveJSProperty('paused', true);
  await expect(open).toBeFocused();
  await open.press('Enter');
  await expect(dialog).toBeVisible();
  await expect(video).toHaveJSProperty('paused', true);
  await page.getByTestId('explainer-close').click();
  await expect(dialog).toBeHidden();
  await expect(open).toBeFocused();
});

test('文字版', async ({ page }) => {
  await openApp(page);
  await page.getByTestId('explainer-open').click({ timeout: 5_000 });
  const transcript = page.getByTestId('explainer-transcript');
  await expect(transcript).toHaveAttribute('href', 'explainer.txt');
  await transcript.click();
  await expect(page).toHaveURL(/\/tangshi-gpt\/explainer\.txt$/);
  await expect(page.locator('body')).toContainText('猜下一个字');
});

test('训练中播放不影响训练', async ({ page }) => {
  await openApp(page, '?backend=webgl');
  await waitReady(page);
  const toggle = page.getByTestId('start-toggle');
  await toggle.click();
  await waitForStep(page, 5);
  const before = await num(page, 'step');
  await page.getByTestId('explainer-open').click({ timeout: 5_000 });
  const video = page.getByTestId('explainer-video');
  await video.evaluate((el: HTMLVideoElement) => el.play());
  await page.waitForTimeout(10_000);
  await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.currentTime)).toBeGreaterThan(1);
  await page.getByTestId('explainer-close').click();
  await expect(page.getByTestId('explainer-dialog')).toBeHidden();
  expect(await num(page, 'step')).toBeGreaterThan(before);
  await expect(toggle).toHaveText('暂停');
  await toggle.click();
});

test('视频加载失败', async ({ page }) => {
  await page.route('**/explainer.mp4', (route) => route.fulfill({ status: 404, body: '' }));
  await openApp(page);
  await page.getByTestId('explainer-open').click({ timeout: 5_000 });
  const error = page.getByTestId('explainer-error');
  await expect(error).toBeVisible();
  await expect(error).toHaveText('视频加载失败，可以先看文字版。');
  await expect(page.getByTestId('explainer-transcript')).toBeVisible();
});

test('视频临时加载失败：重新打开对话框会重试，成功后清除提示', async ({ page }) => {
  let failed = 0;
  await page.route('**/explainer.mp4', (route) => failed++ === 0
    ? route.fulfill({ status: 404, body: '' })
    : route.continue());
  await openApp(page);
  const open = page.getByTestId('explainer-open');
  const error = page.getByTestId('explainer-error');
  const video = page.getByTestId('explainer-video');
  await open.click({ timeout: 5_000 });
  await expect(error).toBeVisible();
  await page.getByTestId('explainer-close').click();
  await open.click();
  await expect(error).toBeHidden();
  await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.readyState)).toBeGreaterThanOrEqual(1);
  await expect(video).toHaveJSProperty('error', null);
  expect(failed).toBeGreaterThanOrEqual(2);
});

test('手机上暂停时，播放控件不盖住字幕', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  // 片头画面在 1–3.8 秒之间不动，1 秒和 3.5 秒分别是它的两条字幕，只有字幕在变（timeline.test.ts 核对这两个时刻）
  const [first, second] = [1, 3.5];
  await openApp(page);
  await page.getByTestId('explainer-open').click({ timeout: 5_000 });
  const video = page.getByTestId('explainer-video');
  const shot = async (time: number, controls: boolean) => {
    await video.evaluate(async (el: HTMLVideoElement, [time, controls]) => {
      el.controls = controls;
      if (el.currentTime !== time) {
        await new Promise((r) => { el.addEventListener('seeked', r, { once: true }); el.currentTime = time; });
      }
    }, [time, controls] as const);
    await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.readyState)).toBeGreaterThanOrEqual(2);
    await page.waitForTimeout(1_000); // 等这一帧和控件都画出来
    return video.screenshot();
  };
  const withControls = await shot(second, true);
  const plain = await shot(second, false);
  const earlier = await shot(first, false);
  const controlRows = await changedRows(page, withControls, plain, 8);
  const captionRows = await changedRows(page, earlier, plain, 64);
  expect(controlRows.length).toBeGreaterThan(0); // 确实量到了控件
  expect(captionRows.length).toBeGreaterThan(0);
  expect(Math.max(...captionRows)).toBeLessThan(Math.min(...controlRows));
});

test('窄屏加载数据时也能打开对话框', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  const release = await holdDataset(page);
  try {
    await openApp(page);
    await expect(page.getByTestId('start-toggle')).toBeDisabled();
    await page.getByTestId('explainer-open').click({ timeout: 5_000 });
    for (const testId of ['explainer-dialog', 'explainer-video']) {
      const box = await page.getByTestId(testId).boundingBox();
      expect(box).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(375);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  } finally {
    release();
  }
});
