// MT19937 with CPython's init_by_array for integral 32-bit world seeds.
// State remains plain data so a checkpoint continues the same stream.
export type Stream = { index: number; words: number[] }
export function stream(seed: number): Stream {
  const w = [19650218]
  for (let i = 1; i < 624; i++) w[i] = (Math.imul(1812433253, w[i - 1] ^ (w[i - 1] >>> 30)) + i) >>> 0
  let j = 1
  for (const pass of [0, 1]) {
    for (let i = 0; i < 624 - pass; i++) {
      const a = w[j - 1]
      w[j] =
        ((w[j] ^ Math.imul(a ^ (a >>> 30), pass ? 1566083941 : 1664525)) +
          (pass ? -j : Math.abs(seed))) >>>
        0
      if (++j === 624) {
        w[0] = w[623]
        j = 1
      }
    }
  }
  w[0] = 0x80000000
  return { words: w, index: 624 }
}
function word(s: Stream) {
  const w = s.words
  if (s.index === 624) {
    for (let i = 0; i < 624; i++) {
      const x = (w[i] & 0x80000000) | (w[(i + 1) % 624] & 0x7fffffff)
      w[i] = (w[(i + 397) % 624] ^ (x >>> 1) ^ (x & 1 ? 0x9908b0df : 0)) >>> 0
    }
    s.index = 0
  }
  let v = w[s.index++]
  v ^= v >>> 11
  v ^= (v << 7) & 0x9d2c5680
  v ^= (v << 15) & 0xefc60000
  return (v ^ (v >>> 18)) >>> 0
}
export function uniform(s: Stream) {
  return ((word(s) >>> 5) * 67108864 + (word(s) >>> 6)) / 9007199254740992
}
export function below(s: Stream, n: number) {
  if (n < 1) throw Error('Пустой диапазон')
  const shift = Math.clz32(n)
  let v
  do {
    v = word(s) >>> shift
  } while (v >= n)
  return v
}
