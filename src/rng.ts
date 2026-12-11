// 可复现的伪随机数（mulberry32）：单测用，页面带 ?seed= 时初始化、取 batch、采样也用它

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** ?seed= 是 0 或正整数时返回它，没写、写错都返回 null（按不可复现处理） */
export function seedFromSearch(search: string): number | null {
  const raw = new URLSearchParams(search).get('seed');
  return raw !== null && /^\d+$/.test(raw) ? Number(raw) : null;
}
