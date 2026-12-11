// 基线：不用神经网络也能做到的验证 loss，给 loss 曲线当尺子。
// 瞎蒙 = ln V；字频 = 只按每个字的频率猜（unigram，加 0.5 平滑）；前一字 = 只看前一个字猜（bigram，Witten-Bell 插值到 unigram）。
// 第 6、12、18、24 位一定是标点，模型很快就学会这条规则，所以字频和前一字在这些位置都按规则记 0，这样和模型比才公平

export interface Baseline {
  label: string;
  value: number;
}

const ALPHA = 0.5; // unigram 的加法平滑

export function computeBaselines(train: number[][], val: number[][], V: number, bosId: number): Baseline[] {
  const uni = new Float64Array(V); // 每个字在训练集里出现的次数
  let N = 0;
  const bi = new Map<number, number>(); // 键 prev * V + cur：这个字对出现的次数
  const ctxN = new Float64Array(V); // 以某个字为前一字的次数
  const ctxU = new Float64Array(V); // 某个字后面出现过多少种不同的字
  for (const seq of train) {
    let prev = bosId;
    for (const id of seq) {
      uni[id]++;
      N++;
      const key = prev * V + id;
      const n = bi.get(key) ?? 0;
      if (n === 0) ctxU[prev]++;
      bi.set(key, n + 1);
      ctxN[prev]++;
      prev = id;
    }
  }
  const pUni = (id: number) => (uni[id] + ALPHA) / (N + ALPHA * V);
  const pBi = (prev: number, id: number) => {
    const n = ctxN[prev];
    if (n === 0) return pUni(id); // 没见过这个前一字：退化成 unigram
    const lambda = n / (n + ctxU[prev]);
    return lambda * ((bi.get(prev * V + id) ?? 0) / n) + (1 - lambda) * pUni(id);
  };

  let sumUni = 0;
  let sumBi = 0;
  let count = 0;
  for (const seq of val) {
    let prev = bosId;
    seq.forEach((id, pos) => {
      count++;
      if (pos % 6 !== 5) {
        sumUni -= Math.log(pUni(id));
        sumBi -= Math.log(pBi(prev, id));
      }
      prev = id;
    });
  }
  return [
    { label: '瞎蒙', value: Math.log(V) },
    { label: '字频', value: sumUni / count },
    { label: '前一字', value: sumBi / count },
  ];
}
