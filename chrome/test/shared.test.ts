import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { chapterAt, parseEvents } from '../src/shared/api.ts'
import { normalizeAddress, originPattern } from '../src/shared/settings.ts'
import { toPlainText } from '../src/shared/text.ts'
import type { RemoteProgress } from '../src/shared/types.ts'

describe('settings', () => {
  it('normalizes server addresses', () => {
    assert.equal(normalizeAddress(' 192.168.1.10:8080/ '), 'http://192.168.1.10:8080')
    assert.equal(normalizeAddress('https://a.example/read//'), 'https://a.example/read')
    assert.equal(normalizeAddress('localhost:8080'), 'http://localhost:8080')
    assert.equal(normalizeAddress('ftp://a.example'), '')
    assert.equal(normalizeAddress(''), '')
  })

  it('drops the port from permission patterns', () => {
    assert.equal(originPattern('http://192.168.1.10:8080/x?y'), 'http://192.168.1.10/*')
  })
})

describe('text', () => {
  it('turns HTML into paragraphs and decodes entities once', () => {
    assert.equal(toPlainText('<p>甲&nbsp;乙</p><p>丙<br>丁</p>'), '甲 乙\n丙\n丁')
    assert.equal(toPlainText('&amp;lt;'), '&lt;')
  })

  it('decodes punctuation entities and keeps unknown ones', () => {
    assert.equal(toPlainText('&#8220;好&#x201D;&hellip;&mdash;&#39;嗯&#39;&#151;'), '“好”…—\'嗯\'—')
    assert.equal(toPlainText('A&B; &foo; &constructor; &#0; &#xD800;'), 'A&B; &foo; &constructor; &#0; &#xD800;')
  })
})

describe('api', () => {
  it('finds the chapter after a volume title', () => {
    const chapters = [1, 2, 5].map((index) => ({ index, title: '' }))
    assert.equal(chapterAt(chapters, 0), 0)
    assert.equal(chapterAt(chapters, 2), 1)
    assert.equal(chapterAt(chapters, 3), 2)
    assert.equal(chapterAt(chapters, 9), 2)
  })

  it('parses progress events across chunks', () => {
    const got: RemoteProgress[] = []
    const on = (e: RemoteProgress) => got.push(e)
    let rest = parseEvents(': hi\r\n\r\nevent: progress\r\ndata: {"bookId":3,"ind', on)
    assert.equal(got.length, 0)
    rest = parseEvents(rest + 'ex":7,"pos":1200}\r\n\r\nevent: other\r\ndata: {}\r\n\r\n', on)
    assert.equal(rest, '')
    assert.deepEqual(got, [{ bookId: 3, index: 7, pos: 1200 }])
  })
})
