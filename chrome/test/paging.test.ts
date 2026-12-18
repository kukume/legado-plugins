import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { offsetToPos, pageAt, pageEnd, pageStart, paginate, posToOffset, skipSpace } from '../src/shared/paging.ts'

/** 每页放得下 n 个字 */
const fit = (n: number) => (start: number, end: number) => end - start <= n

function pages(text: string, n: number, maxChars = 0): string[] {
  const out: string[] = []
  for (let i = 0; i < text.length; ) {
    const end = pageEnd(text, i, fit(n), maxChars)
    out.push(text.slice(i, end))
    i = skipSpace(text, end)
  }
  return out
}

describe('paging', () => {
  const text = Array.from({ length: 500 }, (_, i) => String.fromCharCode(0x4e00 + i)).join('')

  it('fills each page and keeps every character', () => {
    for (const n of [1, 2, 31, 32, 33, 64, 100, 499, 500, 900]) {
      const p = pages(text, n)
      assert.equal(p.join(''), text)
      assert.equal(p[0].length, Math.min(n, 500))
    }
  })

  it('honours the configured maximum', () => {
    assert.equal(pages(text, 100, 40)[0].length, 40)
    assert.equal(pages(text, 20, 40)[0].length, 20)
  })

  it('always advances even when nothing fits', () => {
    assert.equal(pageEnd(text, 10, () => false), 11)
    assert.equal(pageStart(text, 10, () => false), 9)
  })

  it('goes back to the page that ends where the current one starts', () => {
    assert.equal(pageStart(text, 300, fit(80)), 220)
    assert.equal(pageEnd(text, 220, fit(80)), 300)
    assert.equal(pageStart(text, 50, fit(80)), 0)
    assert.equal(pageStart(text, 500, fit(80)), 420)
  })

  it('does not split emoji', () => {
    const t = '甲😀乙😀丙'
    for (const n of [1, 2, 3]) {
      for (const p of pages(t, n)) assert.ok(p.isWellFormed(), p)
      assert.equal(pages(t, n).join(''), t)
      for (let e = t.length; e > 0; ) {
        const s = pageStart(t, e, fit(n))
        assert.ok(s < e && t.slice(s, e).isWellFormed())
        e = s
      }
    }
  })

  it('paginates the whole chapter', () => {
    const starts = paginate(text, 0, fit(80))
    assert.deepEqual(starts, [0, 80, 160, 240, 320, 400, 480])
    assert.equal(pageAt(starts, 0), 0)
    assert.equal(pageAt(starts, 79), 0)
    assert.equal(pageAt(starts, 80), 1)
    assert.equal(pageAt(starts, 9999), 6)
  })

  it('keeps the current page start when paginating again', () => {
    assert.deepEqual(paginate(text, 160, fit(70)), [0, 20, 90, 160, 230, 300, 370, 440])
  })

  it('skips whitespace between pages and never loops', () => {
    const t = '\n　　甲乙\n\n　　丙丁戊\n\n\n己\n'
    for (const n of [1, 2, 3, 5, 100]) {
      const at = paginate(t, 0, fit(n))
      for (const anchor of at) {
        const starts = paginate(t, anchor, fit(n))
        assert.ok(starts.every((s, i) => !i || s > starts[i - 1]), `${n}/${anchor}: ${starts}`)
        assert.ok(starts.includes(anchor))
        const joined = starts.map((s, i) => t.slice(s, starts[i + 1])).join('')
        assert.equal(joined.replace(/\s/g, ''), '甲乙丙丁戊己')
      }
    }
  })

  it('maps offsets to positions without falling back a page', () => {
    for (let i = 0; i < text.length; i += 7) assert.ok(posToOffset(text, offsetToPos(text, i)) >= i)
    assert.equal(posToOffset(text, 0), 0)
    assert.equal(posToOffset(text, 10000), text.length - 1)
    assert.equal(offsetToPos('', 0), 0)
  })
})
