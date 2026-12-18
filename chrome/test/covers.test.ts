import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { subtract, type Rect } from '../src/content/covers.ts'

const rect = (left: number, top: number, right: number, bottom: number): Rect => ({ left, top, right, bottom })
const size = (rs: Rect[]) => rs.reduce((n, r) => n + (r.right - r.left) * (r.bottom - r.top), 0)

describe('covers', () => {
  it('cuts holes out of the overlay', () => {
    const area = rect(0, 0, 100, 100)
    assert.deepEqual(subtract(area, []), [area])
    assert.deepEqual(subtract(area, [rect(-10, -10, 200, 20)]), [rect(0, 20, 100, 100)])
    assert.deepEqual(subtract(area, [rect(-1, -1, 101, 101)]), [])
    assert.deepEqual(subtract(area, [rect(200, 0, 300, 50)]), [area])
    // 重叠的洞只挖一次
    assert.equal(size(subtract(area, [rect(10, 10, 50, 50), rect(30, 30, 70, 70)])), 10000 - (1600 + 1600 - 400))
  })
})
