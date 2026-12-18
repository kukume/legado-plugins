import { toPlainText } from './text.ts'
import type { Book, Chapter, RemoteProgress } from './types.ts'

export interface ApiConfig {
  address: string
  apiKey: string
  /** 本插件实例的 id：服务器推送进度时跳过本端自己保存的 */
  clientId: string
}

/** fetch 超过 30 秒没有响应时 Chrome 会直接终止后台脚本，所以要在这之前自己超时 */
const TIMEOUT_MS = 28_000

type Json = Record<string, unknown>
const str = (v: unknown) => (typeof v === 'string' ? v : '')
const num = (v: unknown) => (typeof v === 'number' ? v : 0)

function toBook(o: Json): Book {
  return {
    id: num(o.id),
    name: str(o.name),
    author: str(o.author),
    latestChapterTitle: str(o.latestChapterTitle),
    durChapterIndex: num(o.durChapterIndex),
    durChapterPos: num(o.durChapterPos),
    durChapterTitle: str(o.durChapterTitle),
    durChapterTime: num(o.durChapterTime),
  }
}

function headers(c: ApiConfig): Record<string, string> {
  return { 'X-API-Key': c.apiKey, 'X-Client-Id': c.clientId }
}

async function request(c: ApiConfig, path: string, init: { method?: string; body?: unknown } = {}): Promise<unknown> {
  if (!c.address || !c.apiKey) throw new Error('请先在侧边栏的设置中填写服务器地址和 API Key')
  let res: Response
  let body: string
  try {
    res = await fetch(`${c.address}/openapi/v1${path}`, {
      method: init.method ?? 'GET',
      headers: { ...headers(c), ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
      body: init.body ? JSON.stringify(init.body) : undefined,
      credentials: 'omit',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    body = await res.text()
  } catch (e) {
    throw new Error(e instanceof DOMException && e.name === 'TimeoutError' ? '请求超时，请重试' : '无法连接服务器')
  }
  let json: unknown
  try {
    json = JSON.parse(body)
  } catch {
    json = undefined
  }
  if (!res.ok) throw new Error(str((json as Json | undefined)?.error) || `服务器返回错误（HTTP ${res.status}）`)
  if (json === undefined) throw new Error('返回的不是阅读 Web 的数据，请检查服务器地址')
  return json
}

/** 书架（只保留文字书：听书、视频、漫画不支持） */
export async function getShelf(c: ApiConfig): Promise<Book[]> {
  const data = await request(c, '/shelf')
  if (!Array.isArray(data)) throw new Error('书架数据格式错误')
  return data.filter((o: Json) => !o.isAudio && !o.isVideo && !o.isImage).map(toBook)
}

/** 书（含服务器上最新的进度）和目录（去掉卷名） */
export async function getBook(c: ApiConfig, id: number): Promise<{ book: Book; chapters: Chapter[] }> {
  const json = (await request(c, `/books/${id}`)) as { book?: Json; chapters?: Json[] }
  if (!json.book || !Array.isArray(json.chapters)) throw new Error('目录数据格式错误')
  const chapters = json.chapters
    .filter((o) => !o.isVolume && typeof o.index === 'number')
    .map((o) => ({ index: num(o.index), title: str(o.title) || `第${num(o.index) + 1}章` }))
  if (!chapters.length) throw new Error('这本书没有章节，请先在网页中更新目录')
  return { book: toBook(json.book), chapters }
}

/** 正文。不在这里记录进度：预加载下一章时也会调用 */
export async function getContent(c: ApiConfig, bookId: number, index: number): Promise<string> {
  const json = (await request(c, `/books/${bookId}/content?index=${index}&saveProgress=false`)) as Json
  const text = toPlainText(str(json.content))
  if (!text) throw new Error('正文为空')
  return text
}

export async function putProgress(c: ApiConfig, bookId: number, index: number, pos: number, title: string): Promise<void> {
  await request(c, `/books/${bookId}/progress`, { method: 'PUT', body: { index, pos, title } })
}

/** 进度（服务器目录序号）对应的目录列表下标：停在卷名上时取它后面的第一章 */
export function chapterAt(chapters: Chapter[], serverIndex: number): number {
  const i = chapters.findIndex((c) => c.index >= serverIndex)
  return i >= 0 ? i : chapters.length - 1
}

/** 从 SSE 文本中取出完整的事件；返回剩下不完整的部分 */
export function parseEvents(buffer: string, onProgress: (e: RemoteProgress) => void): string {
  const blocks = buffer.replace(/\r\n?/g, '\n').split('\n\n')
  const rest = blocks.pop() ?? ''
  for (const block of blocks) {
    const lines = block.split('\n')
    if (!lines.some((l) => /^event: ?progress$/.test(l))) continue
    const data = lines.filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('\n')
    try {
      const o = JSON.parse(data) as Json
      onProgress({ bookId: num(o.bookId), index: num(o.index), pos: num(o.pos) })
    } catch {
      // 忽略格式不对的事件
    }
  }
  return rest
}

/** 服务器每 25 秒发一次心跳，超过这么久没有数据就当作断线 */
const IDLE_MS = 70_000

/** 订阅其他端的进度，断线自动重连，直到 signal 中止 */
export async function watchProgress(c: ApiConfig, onProgress: (e: RemoteProgress) => void, signal: AbortSignal): Promise<void> {
  let wait = 3_000
  while (!signal.aborted) {
    const idle = new AbortController()
    let timer = setTimeout(() => idle.abort(), IDLE_MS)
    try {
      const res = await fetch(`${c.address}/openapi/v1/events`, {
        headers: { ...headers(c), Accept: 'text/event-stream' },
        credentials: 'omit',
        signal: AbortSignal.any([signal, idle.signal]),
      })
      if (res.ok && res.body) {
        wait = 3_000
        const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
        let buffer = ''
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          clearTimeout(timer)
          timer = setTimeout(() => idle.abort(), IDLE_MS)
          buffer = parseEvents(buffer + value, onProgress)
        }
      }
    } catch {
      // 断线：等一会儿重连
    }
    clearTimeout(timer)
    if (signal.aborted) return
    await new Promise((r) => setTimeout(r, wait))
    wait = Math.min(wait * 2, 60_000)
  }
}
