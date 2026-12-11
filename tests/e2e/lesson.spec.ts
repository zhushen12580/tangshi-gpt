import { expect, test } from '@playwright/test';
import { num, openApp, waitForStep, waitReady } from './helpers';

test('猜下一个字面板：默认前文的标准答案、不在数据集的前文、字表外的字、随训练刷新；图例里有三条基线', async ({ page }) => {
  await openApp(page, '?backend=webgl');
  await waitReady(page);
  await expect(page.getByTestId('baselines')).toHaveText(/^基线：瞎蒙 \d\.\d\d · 字频 \d\.\d\d · 前一字 \d\.\d\d$/);

  // 第 0 步的面板：前 10 个候选，正确答案「河」不在前 10 时补在末尾
  const rows = page.getByTestId('probs-list').locator('li');
  const answer = page.getByTestId('probs-answer');
  await expect(page.getByTestId('probs-step')).toHaveText('来自第 0 步的模型', { timeout: 60_000 });
  expect(await rows.count()).toBeGreaterThanOrEqual(10);
  expect(await rows.count()).toBeLessThanOrEqual(11);
  await expect(answer).toHaveText(/^正确答案「河」：概率 \d[\d.]*% · 扣分 −ln\(概率\) = \d+\.\d\d$/);
  await expect(page.getByTestId('probs-list').locator('li.answer .prob-char')).toHaveText('河');

  // 通俗版《静夜思》不在数据集里：没有标准答案，只有前 10 个候选
  const input = page.getByTestId('probs-input');
  const view = page.getByTestId('probs-view');
  await input.fill('床前明月光');
  await view.click();
  await expect(answer).toHaveText('这段前文不在数据集里，没有标准答案。', { timeout: 60_000 });
  await expect(rows).toHaveCount(10);
  await expect(page.getByTestId('probs-error')).toHaveText('');

  await input.fill('ok');
  await input.press('Enter');
  await expect(page.getByTestId('probs-error')).toHaveText('以下字符不在字表中：o、k');
  await expect(answer).toHaveText('这段前文不在数据集里，没有标准答案。'); // 面板不变

  // 训练到第 50 步后，面板跟着里程碑刷新
  await input.fill('白日依山尽，黄');
  await view.click();
  await expect(answer).toHaveText(/^正确答案「河」/, { timeout: 60_000 });
  const btn = page.getByTestId('start-toggle');
  await btn.click();
  await waitForStep(page, 50);
  await expect(page.getByTestId('probs-step')).toHaveText('来自第 50 步的模型', { timeout: 60_000 });
  await btn.click();
  await expect(btn).toHaveText('继续', { timeout: 60_000 });

  // 轮数 = 步数 × 64 / 训练集大小。第 50 步就是验证 loss 最低的那步：停在第 50 步时「回到最好的一步」不可点；
  // 暂停落在第 51 步里时，那一步会在后台做完，这时当前步已经过了最好的那步，按钮可点
  await expect(page.getByTestId('epochs')).toHaveText(/^0\.\d$/);
  const restoreBest = page.getByTestId('restore-best');
  await page.waitForTimeout(3_000); // 让后台那一步做完
  if ((await num(page, 'step')) === 50) await expect(restoreBest).toBeDisabled();
  else await expect(restoreBest).toBeEnabled();

  // 再练几步（验证 loss 没有新的里程碑，最好的仍是第 50 步）：可以点，点了就回到第 50 步
  await btn.click();
  await waitForStep(page, 53, 120_000);
  await btn.click();
  await expect(btn).toHaveText('继续', { timeout: 60_000 });
  await expect(restoreBest).toBeEnabled();
  const valAt50 = await page.getByTestId('loss-val').textContent();
  await restoreBest.click();
  await expect(page.getByTestId('step')).toHaveText('50', { timeout: 60_000 });
  await expect(restoreBest).toBeDisabled();
  await expect(page.getByTestId('loss-val')).toHaveText(valAt50 ?? '');
  await expect(page.getByTestId('probs-step')).toHaveText('来自第 50 步的模型', { timeout: 60_000 });
  await expect(btn).toHaveText('继续');
  await expect(btn).toBeEnabled();
});
