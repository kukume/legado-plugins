import assert from 'node:assert/strict'
import { beforeEach, describe, it, mock } from 'node:test'
import { Reader } from '../src/background/reader.ts'

const TEXT = '字'.repeat(1000)

/** 假的服务器和 chrome.storage */
let server: { index: number; pos: number; time: number; online: boolean; puts: number[] }
let areas: Record<'local' | 'session', Record<string, unknown>>

const area = (name: 'local' | 'session') => ({
  get: async (keys: string | string[]) => {
    const all = areas[name]
    return structuredClone(Object.fromEntries([keys].flat().filter((k) => k in all).map((k) => [k, all[k]])))
  },
  set: async (o: object) => void Object.assign(areas[name], structuredClone(o)),
  remove: async (k: string) => void delete areas[name][k],
})

const settle = async () => {
  for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r))
}

async function start(): Promise<Reader> {
  const reader = new Reader(async () => ({ address: 'http://s', apiKey: 'k', clientId: 'c' }), () => {})
  await reader.ready
  return reader
}

async function read(reader: Reader, offset: number): Promise<void> {
  reader.move(offset, '')
  mock.timers.tick(1000)
  await settle()
}

/** 隔了一段时间后又有人要看正文 */
async function wakeLater(reader: Reader): Promise<void> {
  mock.timers.tick(61_000)
  reader.wake()
  await settle()
}

describe('reader progress', () => {
  beforeEach(() => {
    mock.timers.reset()
    mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 })
    server = { index: 0, pos: 0, time: 1, online: true, puts: [] }
    areas = { local: {}, session: {} }
    Object.assign(globalThis, {
      chrome: { storage: { local: area('local'), session: area('session') } },
      fetch: async (url: string, init: RequestInit) => {
        if (!server.online) throw new TypeError('offline')
        if (init.method === 'PUT') {
          const p = JSON.parse(String(init.body)) as { index: number; pos: number }
          Object.assign(server, { index: p.index, pos: p.pos, time: Date.now() })
          server.puts.push(p.pos)
          return Response.json({ ok: true })
        }
        if (url.includes('/content')) return Response.json({ content: TEXT })
        return Response.json({
          book: { id: 1, name: 'b', durChapterIndex: server.index, durChapterPos: server.pos, durChapterTime: server.time },
          chapters: [{ index: 0, title: 'a' }, { index: 1, title: 'b' }],
        })
      },
    })
  })

  it('keeps the position and saves it later after a failed save', async () => {
    const reader = await start()
    await reader.open(1)
    server.online = false
    await read(reader, 500)
    server.online = true
    await wakeLater(reader)
    assert.equal(reader.state.offset, 500)
    assert.equal(server.pos, 5000)
    assert.deepEqual(areas.local.pending, {})
  })

  it('survives a browser restart while offline', async () => {
    const first = await start()
    await first.open(1)
    server.online = false
    await read(first, 500)
    server.online = true
    areas.session = {}
    const reader = await start()
    reader.wake()
    await settle()
    assert.equal(reader.state.offset, 500)
    assert.equal(server.pos, 5000)
  })

  it('follows another device that read on after the failed save', async () => {
    const reader = await start()
    await reader.open(1)
    server.online = false
    await read(reader, 500)
    mock.timers.tick(1000)
    Object.assign(server, { online: true, pos: 8000, time: Date.now() })
    await wakeLater(reader)
    assert.equal(reader.state.offset, 800)
    assert.deepEqual(server.puts, [])
    assert.deepEqual(areas.local.pending, {})
  })

  it('still follows other devices after a successful save', async () => {
    const reader = await start()
    await reader.open(1)
    await read(reader, 500)
    await wakeLater(reader)
    assert.equal(reader.state.offset, 500)
    Object.assign(server, { pos: 2000, time: Date.now() })
    await wakeLater(reader)
    assert.equal(reader.state.offset, 200)
  })
})
