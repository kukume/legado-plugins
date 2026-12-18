import { chapterAt, getBook, getContent, putProgress, type ApiConfig } from '../shared/api.ts'
import { offsetToPos, posToOffset } from '../shared/paging.ts'
import type { Book, Chapter, RemoteProgress } from '../shared/types.ts'

/** 打开一章后停在哪里：章内位置（0~10000），或最后一页 */
type At = number | 'end'

/** 还没有存到服务器的进度 */
interface Pending {
  bookId: number
  /** 服务器目录中的序号 */
  index: number
  pos: number
  title: string
  /** 读到这里的时间 */
  at: number
}

export interface ReaderState {
  /** 其中的进度是上次与服务器一致时的，不含本端还没保存成功的 */
  book: Book | null
  chapters: Chapter[]
  index: number
  text: string
  offset: number
  loading: boolean
  error: string
  /** 正在加载（或加载失败）的章节加载完后停在哪里 */
  at: At
  /** 上次向服务器核对进度的时间 */
  checkedAt: number
}

const EMPTY: ReaderState = {
  book: null,
  chapters: [],
  index: 0,
  text: '',
  offset: 0,
  loading: false,
  error: '',
  at: 0,
  checkedAt: 0,
}

/** 刚点开、还没有取到书本信息时先记下 id，失败后可以重试 */
const UNKNOWN_BOOK: Omit<Book, 'id'> = {
  name: '',
  author: '',
  latestChapterTitle: '',
  durChapterIndex: 0,
  durChapterPos: 0,
  durChapterTitle: '',
  durChapterTime: 0,
}

const SAVE_DELAY_MS = 1_000
const CHECK_INTERVAL_MS = 60_000
const CACHE_MAX = 10

/**
 * 阅读状态。后台脚本随时会被 Chrome 终止，所以每次变化都写进 storage.session，
 * 重新启动时恢复；正在读的书另存在 storage.local，重启浏览器后接着读
 */
export class Reader {
  state: ReaderState = { ...EMPTY }
  readonly ready: Promise<void>

  private readonly config: () => Promise<ApiConfig>
  private readonly onChange: (origin: string) => void
  /** 每次打开书或章节加一：较早的请求后返回时丢弃 */
  private generation = 0
  private inFlight = false
  private saveTimer: ReturnType<typeof setTimeout> | undefined
  /** 各本书没保存成功的进度。存在 storage.local，断网、重启浏览器后还能补存 */
  private pending: Record<number, Pending> = {}
  /** 保存请求排队发送：较早的请求不会后到，盖掉较新的进度 */
  private saving: Promise<void> = Promise.resolve()
  private readonly cache = new Map<string, Promise<string>>()

  constructor(config: () => Promise<ApiConfig>, onChange: (origin: string) => void) {
    this.config = config
    this.onChange = onChange
    this.ready = this.restore()
  }

  private async restore(): Promise<void> {
    const { lastBook, pending } = await chrome.storage.local.get<{ lastBook?: Book; pending?: Record<number, Pending> }>(['lastBook', 'pending'])
    this.pending = pending ?? {}
    const { reader } = await chrome.storage.session.get<{ reader?: ReaderState }>('reader')
    if (reader) {
      this.state = reader
      return
    }
    if (lastBook) this.state = { ...EMPTY, book: lastBook }
  }

  private changed(origin = ''): void {
    void chrome.storage.session.set({ reader: this.state })
    this.onChange(origin)
  }

  /** 有人要看正文：补上还没加载的，隔一段时间没核对过就看看其他端读到哪里了 */
  wake(): void {
    const s = this.state
    if (!s.book || this.inFlight) return
    if (!s.chapters.length) {
      if (!s.error) void this.open(s.book.id)
    } else if (s.loading || (!s.text && !s.error)) {
      // 加载到一半时后台脚本被终止
      void this.load(s.index, s.at, false)
    } else if (!this.saveTimer && (this.pending[s.book.id] || Date.now() - s.checkedAt > CHECK_INTERVAL_MS)) {
      void this.check()
    }
  }

  async open(id: number): Promise<void> {
    this.flush()
    // 取到书本信息之前可能就保存成功了，所以先记下来
    const mine = this.pending[id] as Pending | undefined
    const gen = ++this.generation
    const book = this.state.book?.id === id ? this.state.book : { ...UNKNOWN_BOOK, id }
    this.state = { ...EMPTY, book, loading: true }
    this.inFlight = true
    this.changed()
    try {
      const r = await getBook(await this.config(), id)
      if (gen !== this.generation) return
      this.state.book = r.book
      this.state.chapters = r.chapters
      this.state.checkedAt = Date.now()
      void chrome.storage.local.set({ lastBook: r.book })
      // 上次读到的位置没保存成功，之后也没有在其他端读过：从本端的位置接着读
      const local = mine && mine.at > r.book.durChapterTime ? mine : undefined
      if (local) this.save(local)
      else if (mine) this.forget(mine)
      await this.load(chapterAt(r.chapters, local?.index ?? r.book.durChapterIndex), local?.pos ?? r.book.durChapterPos, false)
    } catch (e) {
      this.fail(gen, e)
    }
  }

  private fail(gen: number, e: unknown): void {
    if (gen !== this.generation) return
    this.inFlight = false
    this.state.loading = false
    this.state.error = e instanceof Error ? e.message : String(e)
    this.changed()
  }

  private async load(index: number, at: At, save: boolean): Promise<void> {
    const { book, chapters } = this.state
    if (!book || !chapters[index]) return
    const gen = ++this.generation
    this.inFlight = true
    Object.assign(this.state, { index, at, text: '', offset: 0, loading: true, error: '' })
    this.changed()
    try {
      const text = await this.content(book.id, chapters[index].index)
      if (gen !== this.generation) return
      this.inFlight = false
      Object.assign(this.state, {
        text,
        offset: at === 'end' ? text.length : posToOffset(text, at),
        loading: false,
      })
      this.changed()
      if (save) this.scheduleSave()
    } catch (e) {
      this.fail(gen, e)
    }
  }

  private async content(bookId: number, serverIndex: number): Promise<string> {
    const key = `${bookId}:${serverIndex}`
    const hit = this.cache.get(key)
    if (hit) return hit
    const p = this.config().then((c) => getContent(c, bookId, serverIndex))
    this.cache.set(key, p)
    if (this.cache.size > CACHE_MAX) this.cache.delete(this.cache.keys().next().value!)
    p.catch(() => this.cache.delete(key))
    return p
  }

  /** 翻页或滚动到 offset */
  move(offset: number, origin: string): void {
    const s = this.state
    if (!s.text || s.loading) return
    s.offset = Math.max(0, Math.min(s.text.length, Math.trunc(offset)))
    this.changed(origin)
    this.scheduleSave()
    // 快读完时预加载下一章
    const next = s.chapters[s.index + 1]
    if (s.book && next && s.offset > s.text.length * 0.6) this.content(s.book.id, next.index).catch(() => {})
  }

  async step(delta: 1 | -1): Promise<void> {
    if (this.state.loading || !this.state.chapters[this.state.index + delta]) return
    await this.load(this.state.index + delta, delta > 0 ? 0 : 'end', true)
  }

  async goto(index: number): Promise<void> {
    await this.load(index, 0, true)
  }

  async retry(): Promise<void> {
    const s = this.state
    if (!s.book || s.loading) return
    if (s.chapters.length) await this.load(s.index, s.at, false)
    else await this.open(s.book.id)
  }

  /** 其他端保存了进度：跟着跳过去（不再保存，否则各端会互相触发） */
  async follow(p: RemoteProgress): Promise<void> {
    const s = this.state
    if (s.book?.id !== p.bookId || !s.chapters.length || s.loading) return
    this.cancelSave()
    const mine = this.pending[p.bookId]
    if (mine) this.forget(mine)
    s.book.durChapterIndex = p.index
    s.book.durChapterPos = p.pos
    s.checkedAt = Date.now()
    const index = chapterAt(s.chapters, p.index)
    if (index !== s.index || !s.text) {
      await this.load(index, p.pos, false)
    } else {
      s.offset = posToOffset(s.text, p.pos)
      this.changed()
    }
  }

  private checking = false
  private async check(): Promise<void> {
    if (this.checking) return
    this.checking = true
    try {
      await this.compare()
    } finally {
      this.checking = false
    }
  }

  private async compare(): Promise<void> {
    const s = this.state
    const known = s.book
    if (!known) return
    const gen = this.generation
    // 正在保存的先等它有结果，否则会把自己刚存的当成其他端的
    await this.saving
    if (gen !== this.generation || this.saveTimer) return
    s.checkedAt = Date.now()
    try {
      const { book, chapters } = await getBook(await this.config(), known.id)
      // 核对期间用户翻了页，以用户的为准
      if (gen !== this.generation || this.saveTimer) return
      const current = s.chapters[s.index]
      const moved = book.durChapterIndex !== known.durChapterIndex || book.durChapterPos !== known.durChapterPos
      s.chapters = chapters
      s.index = chapterAt(chapters, current.index)
      const mine = this.pending[known.id] as Pending | undefined
      if (mine && (!moved || mine.at > book.durChapterTime)) {
        // 之前没保存成功，其他端也没有更新的进度：补存
        this.save(mine)
        this.changed()
      } else if (moved) await this.follow({ bookId: book.id, index: book.durChapterIndex, pos: book.durChapterPos })
      else this.changed()
    } catch {
      // 离线时照常读已加载的内容
    }
  }

  private scheduleSave(): void {
    this.cancelSave()
    this.saveTimer = setTimeout(() => this.flush(), SAVE_DELAY_MS)
  }

  private cancelSave(): void {
    clearTimeout(this.saveTimer)
    this.saveTimer = undefined
  }

  private flush(): void {
    if (!this.saveTimer) return
    this.cancelSave()
    const { book, chapters, index, text, offset } = this.state
    const chapter = chapters[index]
    if (!book || !chapter || !text) return
    this.save({ bookId: book.id, index: chapter.index, pos: offsetToPos(text, offset), title: chapter.title, at: Date.now() })
  }

  private save(p: Pending): void {
    this.pending[p.bookId] = p
    this.storePending()
    this.saving = this.saving.then(async () => {
      // 排队期间又读到了后面，或已经跟随了其他端
      if (this.pending[p.bookId] !== p) return
      try {
        await putProgress(await this.config(), p.bookId, p.index, p.pos, p.title)
      } catch {
        // 不影响阅读：下次翻页、打开浮层或侧边栏时再保存
        return
      }
      this.forget(p)
      const { book } = this.state
      if (book?.id !== p.bookId) return
      Object.assign(book, { durChapterIndex: p.index, durChapterPos: p.pos, durChapterTitle: p.title })
      void chrome.storage.session.set({ reader: this.state })
    })
  }

  private forget(p: Pending): void {
    if (this.pending[p.bookId] !== p) return
    delete this.pending[p.bookId]
    this.storePending()
  }

  private storePending(): void {
    void chrome.storage.local.set({ pending: this.pending })
  }

  /** 服务器地址或 API Key 变了 */
  reset(): void {
    this.generation++
    this.inFlight = false
    this.cancelSave()
    this.cache.clear()
    this.pending = {}
    this.storePending()
    this.state = { ...EMPTY }
    void chrome.storage.local.remove('lastBook')
    this.changed()
  }
}
