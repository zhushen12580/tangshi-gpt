import { expect, test } from '@playwright/test';
import { num, openApp, waitForStep, waitReady } from './helpers';

test('页头的数据集下拉框：缺省是小数据集，选大数据集会带 ?data=wuyan 重新加载，其他参数保留', async ({ page }) => {
  await openApp(page, '?backend=webgl');
  await waitReady(page);
  const select = page.getByTestId('dataset-select');
  await expect(select.locator('option:checked')).toHaveText('唐诗五绝（小）');
  await expect(page.getByTestId('dataset-info')).toHaveText(/^数据集：\d+ 首五言绝句 · 字表 \d+ 字 · 来自 chinese-poetry（MIT）$/);

  await select.selectOption({ label: '唐宋五言（大）' });
  await expect(page).toHaveURL(/[?&]data=wuyan/);
  await expect(page).toHaveURL(/backend=webgl/);
  await waitReady(page);
  await expect(select.locator('option:checked')).toHaveText('唐宋五言（大）');
  const info = (await page.getByTestId('dataset-info').textContent()) ?? '';
  const m = info.match(/^数据集：(\d+) 段唐宋五言（唐 (\d+) \+ 宋 (\d+)） · 字表 (\d+) 字 · 来自 chinese-poetry（MIT）$/);
  expect(m, info).not.toBeNull();
  expect(Number(m![1])).toBe(Number(m![2]) + Number(m![3]));
  expect(Number(m![1])).toBeGreaterThanOrEqual(50_000);
  expect(Math.abs((await num(page, 'loss-baseline')) - Math.log(Number(m![4])))).toBeLessThan(0.001);

  // 大数据集也能训练（软件 WebGL 下字表大了一步更慢）
  const btn = page.getByTestId('start-toggle');
  await btn.click();
  await waitForStep(page, 2, 120_000);
  await btn.click();
  await expect(btn).toHaveText('继续', { timeout: 60_000 });

  // 选回小数据集：训练过了会先确认，确认后参数去掉
  page.once('dialog', (dialog) => dialog.accept());
  await select.selectOption({ label: '唐诗五绝（小）' });
  await expect(page).not.toHaveURL(/data=/);
  await waitReady(page);
  await expect(page.getByTestId('dataset-info')).toHaveText(/首五言绝句/);
});

test('训练过之后换数据集要先确认，取消就留在原数据集', async ({ page }) => {
  await openApp(page, '?backend=webgl');
  await waitReady(page);
  const btn = page.getByTestId('start-toggle');
  await btn.click();
  await waitForStep(page, 1, 120_000);
  await btn.click();
  await expect(btn).toHaveText('继续', { timeout: 60_000 });

  const select = page.getByTestId('dataset-select');
  let message = '';
  page.once('dialog', (dialog) => {
    message = dialog.message();
    return dialog.dismiss();
  });
  await select.selectOption({ label: '唐宋五言（大）' });
  await expect.poll(() => message).toBe('确定换数据集？页面会重新加载，当前训练进度会清空，存档不受影响。');
  await expect(page).not.toHaveURL(/data=/);
  await expect(select.locator('option:checked')).toHaveText('唐诗五绝（小）');
  await expect(page.getByTestId('step')).toHaveText(/^[1-9]\d*$/); // 训练进度还在

  page.once('dialog', (dialog) => dialog.accept());
  await select.selectOption({ label: '唐宋五言（大）' });
  await expect(page).toHaveURL(/data=wuyan/);
});

test('?seed= 让两次打开的第 1 步 loss 相同，并在页头显示种子', async ({ page }) => {
  const firstLoss = async () => {
    await openApp(page, '?backend=webgl&seed=7');
    await waitReady(page);
    await expect(page.getByTestId('seed')).toHaveText('7');
    await expect(page.getByTestId('seed-item')).toBeVisible();
    const btn = page.getByTestId('start-toggle');
    await btn.click();
    await waitForStep(page, 1, 120_000);
    await btn.click();
    await expect(btn).toHaveText('继续', { timeout: 60_000 });
    return page.getByTestId('loss-initial').textContent();
  };
  const a = await firstLoss();
  const b = await firstLoss();
  expect(a).toMatch(/^\d\.\d{3}$/);
  expect(b).toBe(a);
  await openApp(page, '?backend=webgl');
  await waitReady(page);
  await expect(page.getByTestId('seed-item')).toBeHidden();
});

test('未知的 ?data= 值按小数据集并提示', async ({ page }) => {
  await openApp(page, '?backend=webgl&data=foo');
  await waitReady(page);
  await expect(page.getByTestId('backend-notice')).toContainText('未知数据集 foo，已用唐诗五绝');
  await expect(page.getByTestId('dataset-select').locator('option:checked')).toHaveText('唐诗五绝（小）');
});
