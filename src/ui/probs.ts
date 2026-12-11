// 猜下一个字面板：前文之后前 10 个候选的概率条，标准答案（如果有）用朱砂色，并写出它的概率和扣分

import { formatPercent, type Candidate } from '../probs';

export interface ProbsView {
  prefix: string;
  step: number;
  top: Candidate[];
  answer: { char: string; p: number } | null;
}

export interface ProbsPanel {
  update(view: ProbsView): void;
}

export function createProbsPanel(root: HTMLElement): ProbsPanel {
  const stepLabel = document.createElement('p');
  stepLabel.dataset.testid = 'probs-step';
  const list = document.createElement('ol');
  list.dataset.testid = 'probs-list';
  list.className = 'probs';
  const answerLine = document.createElement('p');
  answerLine.dataset.testid = 'probs-answer';
  root.replaceChildren(stepLabel, list, answerLine); // 换掉 HTML 里「数据加载后显示」的空状态

  const row = (c: Candidate, isAnswer: boolean, scale: number) => {
    const li = document.createElement('li');
    li.className = isAnswer ? 'prob answer' : 'prob';
    const char = document.createElement('span');
    char.className = 'prob-char';
    char.textContent = c.char;
    const bar = document.createElement('span');
    bar.className = 'prob-bar';
    bar.style.width = `${(c.p / scale * 100).toFixed(1)}%`; // 条长按最高的候选归一，第 0 步每个字都只有万分之几也看得见
    const pct = document.createElement('span');
    pct.className = 'prob-pct';
    pct.textContent = formatPercent(c.p);
    li.append(char, bar, pct);
    return li;
  };

  return {
    update({ step, top, answer }) {
      stepLabel.textContent = `来自第 ${step} 步的模型`;
      // 答案不在前 10 时补在末尾，总能看到它排在多后面
      const rows = answer && !top.some((c) => c.char === answer.char) ? [...top, answer] : top;
      const scale = Math.max(...rows.map((c) => c.p), Number.MIN_VALUE);
      list.replaceChildren(...rows.map((c) => row(c, c.char === answer?.char, scale)));
      answerLine.textContent = answer
        ? `正确答案「${answer.char}」：概率 ${formatPercent(answer.p)} · 扣分 −ln(概率) = ${(-Math.log(answer.p)).toFixed(2)}`
        : '这段前文不在数据集里，没有标准答案。';
    },
  };
}
