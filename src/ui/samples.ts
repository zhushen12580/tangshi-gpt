// 生成记录：每条一首诗，标注步数、验证 loss、采样方式；新的在最上面。抄自训练集的行用朱砂色，并标出有几行；
// 填了主题的，列出这次加分的字

import { copiedLines, formatMeta, type SampleRecord } from '../sample';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = className;
  e.textContent = text;
  return e;
}

function renderItem(r: SampleRecord, trainLines: Set<string>): HTMLLIElement {
  const li = el('li', 'sample');
  li.dataset.testid = 'sample-item';
  const head = el('p', 'sample-head');
  head.append(el('span', 'sample-meta', formatMeta(r)));
  if (!r.constrained) head.append(el('span', 'format-badge', r.formatOk ? '格式 ✓' : '格式 ✗'));
  const copied = copiedLines(r.text, trainLines);
  const copies = copied.filter(Boolean).length;
  if (copies > 0) head.append(el('span', 'copy-badge', `${copies} 行来自训练集`));
  const chars = [...r.text];
  const poem = el('div', 'poem');
  for (let i = 0; i < chars.length; i += 6) {
    poem.append(el('div', copied[i / 6] ? 'poem-line copied' : 'poem-line', chars.slice(i, i + 6).join('')));
  }
  li.append(head);
  if (r.theme && r.related?.length) li.append(el('p', 'sample-related', `主题「${r.theme}」加分的字：${r.related.join(' ')}`));
  li.append(poem);
  return li;
}

export function renderSamples(root: HTMLElement, list: SampleRecord[], trainLines: Set<string> = new Set()): void {
  if (list.length === 0) {
    const empty = el('p', 'empty', '开始训练后，每 50 步会在这里写一首诗');
    empty.dataset.testid = 'samples-empty';
    root.replaceChildren(empty);
    return;
  }
  const ol = el('ol', 'samples');
  ol.append(...list.map((r) => renderItem(r, trainLines)));
  root.replaceChildren(ol);
}
