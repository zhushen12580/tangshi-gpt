import { expect, type Page } from '@playwright/test';

export async function openApp(page: Page, query = ''): Promise<void> {
  await page.goto('./' + query);
}

/** 规格要求的「10 秒内可用」：故事 1 的加载状态和故事 6(b) 的重试按这个上限断言 */
export const READY_WITHIN = 10_000;

/**
 * 断言 READY_WITHIN 的用例超时后重新量，最多再量 2 次。10 秒是挂钟时间：同一台机器上别的浏览器在训练时，
 * 这个浏览器偶尔整个卡住七八秒（连页面本身都要 7 秒才加载完），单次测量会超时（release 定向复查）。
 * 启动真的变慢时每次都超时，照样失败；重新量过的用例在报告里标为 flaky
 */
export const READY_RETRIES = 2;

/**
 * 等「开始训练」可用。别的用例里就绪只是前提，默认给 60 秒：同一台机器上还有别的浏览器在跑时，
 * 页面偶尔要十几秒才开始执行脚本，10 秒的上限会让测存档等功能的用例误报（release 发现 F-a9817b642d42）
 */
export async function waitReady(page: Page, timeout = 60_000): Promise<void> {
  const btn = page.getByTestId('start-toggle');
  await expect(btn).toBeEnabled({ timeout });
  await expect(btn).toHaveText('开始训练');
}

/** 扣住 poems.json，返回放行函数。比固定推迟确定：机器忙时也一定能看到加载中的状态，10 秒的检查从放行算起 */
export async function holdDataset(page: Page): Promise<() => void> {
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/data/poems.json', async (r) => {
    await released;
    await r.continue();
  });
  return release;
}

/** 第一张热力图画好了：它排在「开始训练」可用之后才画，软件 WebGL 下要编译一批着色器 */
export async function waitHeatmap(page: Page): Promise<void> {
  await expect(page.getByTestId('heatmap-step')).toHaveText('来自第 0 步的模型', { timeout: 30_000 });
}

export async function num(page: Page, testId: string): Promise<number> {
  return parseFloat((await page.getByTestId(testId).textContent()) ?? '');
}

/** 等到步数 ≥ n（软件 WebGL 下 200 步要几分钟） */
export async function waitForStep(page: Page, n: number, timeout = 540_000): Promise<void> {
  await expect.poll(() => num(page, 'step'), { timeout }).toBeGreaterThanOrEqual(n);
}
