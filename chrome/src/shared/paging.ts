/**
 * 按“放不放得下”分页：每页的字数由浮层的实际大小决定，每页取放得下的最长一段。
 * fits(start, end) 判断 text[start, end) 能否放进浮层。
 */
export type Fits = (start: number, end: number) => boolean

/**
 * 满足 ok 的最大 n（1~max）；n 越大越不容易满足。一个都不满足时也返回 1，保证能往下翻。
 * 从 guess 开始找：相邻两页的字数差不多，用上一页的字数当起点只要试几次
 */
function largest(max: number, ok: (n: number) => boolean, guess: number): number {
  let lo = Math.max(1, Math.min(guess, max))
  let hi: number
  if (ok(lo)) {
    for (let step = 1; ; step *= 2) {
      if (lo >= max) return max
      hi = Math.min(lo + step, max)
      if (!ok(hi)) break
      lo = hi
    }
  } else {
    hi = lo
    for (let step = 1; ; step *= 2) {
      lo = hi - step
      if (lo <= 1) {
        lo = 1
        break
      }
      if (ok(lo)) break
      hi = lo
    }
  }
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (ok(mid)) lo = mid
    else hi = mid
  }
  return lo
}

/** 位置落在代理对（emoji 等）中间 */
const splitsPair = (text: string, i: number) =>
  i > 0 && i < text.length && /[\uD800-\uDBFF]/.test(text[i - 1]) && /[\uDC00-\uDFFF]/.test(text[i])

/** 跳过空白，返回 start 之后第一个可见字的位置 */
export function skipSpace(text: string, start: number): number {
  let i = start
  while (i < text.length && /\s/.test(text[i])) i++
  return i
}

const FIRST_GUESS = 32

/** 从 start 开始的一页的结尾 */
export function pageEnd(text: string, start: number, fits: Fits, maxChars = 0, guess = FIRST_GUESS): number {
  const rest = text.length - start
  if (rest <= 0) return text.length
  const max = maxChars > 0 ? Math.min(maxChars, rest) : rest
  const end = start + largest(max, (n) => fits(start, start + n), guess)
  if (!splitsPair(text, end)) return end
  return end - 1 > start ? end - 1 : end + 1
}

/** 以 end 结尾的一页的开头 */
export function pageStart(text: string, end: number, fits: Fits, maxChars = 0, guess = FIRST_GUESS): number {
  // 末尾的空白不显示；前面没有可见的字时就到头了
  while (end > 0 && /\s/.test(text[end - 1])) end--
  if (end <= 0) return 0
  const max = maxChars > 0 ? Math.min(maxChars, end) : end
  const start = end - largest(max, (n) => fits(end - n, end), guess)
  if (!splitsPair(text, start)) return skipSpace(text, start)
  return start + 1 < end ? start + 1 : start - 1
}

/**
 * 整章分页，返回每页的开头。anchor 一定是某一页的开头：浮层改变大小后以当前页为准重新分页，
 * 正在读的这一页开头不变；平时为 0，从章节开头分起
 */
export function paginate(text: string, anchor: number, fits: Fits, maxChars = 0): number[] {
  const starts: number[] = []
  let guess = FIRST_GUESS
  for (let end = anchor; end > 0; ) {
    const start = pageStart(text, end, fits, maxChars, guess)
    guess = end - start
    starts.unshift(start)
    // 剩下的只有空白
    if (!text.slice(0, start).trim()) break
    end = start
  }
  for (let start = skipSpace(text, anchor); start < text.length; ) {
    starts.push(start)
    const end = pageEnd(text, start, fits, maxChars, guess)
    guess = end - start
    start = skipSpace(text, end)
  }
  return starts
}

/** offset 所在的页；超出末尾时为最后一页 */
export function pageAt(starts: number[], offset: number): number {
  let lo = 0
  let hi = starts.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (starts[mid] <= offset) lo = mid
    else hi = mid - 1
  }
  return Math.max(0, lo)
}

/** 字符位置 → 章内位置（0~10000）。向上取整，换算回来时不会落到本页之前 */
export function offsetToPos(text: string, offset: number): number {
  return text.length ? Math.min(10000, Math.ceil((offset / text.length) * 10000)) : 0
}

export function posToOffset(text: string, pos: number): number {
  const p = Math.max(0, Math.min(10000, pos))
  // 10000 是“读到末尾”：退一个字，显示包含最后一个字的那一页，而不是空白
  return Math.min(Math.floor((p / 10000) * text.length), Math.max(0, text.length - 1))
}
