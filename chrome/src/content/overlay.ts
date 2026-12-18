import { pageAt, pageEnd, paginate, type Fits } from '../shared/paging.ts'
import type { Mode, View } from '../shared/types.ts'
import { backgroundOf, clippingAncestors, textSource } from './dom.ts'
import { findCovers, subtract, type Rect } from './covers.ts'
import { Layer } from './layer.ts'

const CSS_TEXT = `
  .box { position: fixed; box-sizing: border-box; overflow: hidden; contain: layout paint style; }
  .box.clickable { pointer-events: auto; cursor: default; user-select: none; }
  .text { position: absolute; overflow: hidden; overflow-wrap: anywhere; }
  .text.single { white-space: nowrap; }
`

/** 大小停止变化这么久之后再给整章重新分页 */
const REPAGINATE_DELAY_MS = 150

/** 多久看一次网页的颜色和挡在前面的东西有没有变 */
const WATCH_MS = 100

/** 至少放得下这么多字才显示：验证码、数量这样的小输入框每页只有一两个字，没法读 */
const MIN_CHARS = 7

const px = (v: string) => parseFloat(v) || 0

export function hasRoom(el: HTMLElement, mode: Mode): boolean {
  const r = el.getBoundingClientRect()
  const cs = getComputedStyle(el)
  const font = px(cs.fontSize)
  const padX = mode === 'input' ? px(cs.paddingLeft) + px(cs.paddingRight) : 0
  return r.width - padX >= font * MIN_CHARS && r.height >= font
}

export interface OverlayEvents {
  onTurn(dir: 1 | -1): void
}

/** 盖在一个元素上的文字：跟着元素移动，按元素的大小分页 */
export class Overlay {
  readonly target: HTMLElement
  private readonly mode: Mode
  private readonly layer = new Layer(CSS_TEXT)
  private readonly box = document.createElement('div')
  private readonly textEl = document.createElement('div')
  /** 只放得下一行 */
  private single = false
  private readonly clips: Element[]
  private readonly inset: { left: number; top: number; right: number; bottom: number }
  /** 文字与浮层边缘的距离 */
  private pad = { left: 0, top: 0, right: 0, bottom: 0 }
  private view: View
  /** 字体和颜色取自这个元素 */
  private source: Element
  private watchedAt = 0
  /** 网页中挡在前面的东西，浮层在这些位置挖空 */
  private covers: Element[] | 'all' = []
  private geometry = ''
  private size = ''
  /** 本章每一页的开头 */
  private starts: number[] = []
  private page = 0
  private start = 0
  private resizeTimer: ReturnType<typeof setTimeout> | undefined
  /** 分页时给页码预留的位置：这时还不知道一共有几页，先按位数占住 */
  private reserved = ''

  constructor(target: HTMLElement, mode: Mode, view: View, events: OverlayEvents) {
    this.target = target
    this.mode = mode
    this.view = view
    this.source = mode === 'input' ? target : textSource(target)
    this.clips = clippingAncestors(target)

    const cs = getComputedStyle(target)
    const border = { left: px(cs.borderLeftWidth), top: px(cs.borderTopWidth), right: px(cs.borderRightWidth), bottom: px(cs.borderBottomWidth) }
    const padding = { left: px(cs.paddingLeft), top: px(cs.paddingTop), right: px(cs.paddingRight), bottom: px(cs.paddingBottom) }
    if (mode === 'input') {
      // 只盖住写字的区域（连同占位文字），边框和内边距里的图标留着
      this.inset = {
        left: border.left + padding.left,
        top: border.top + padding.top,
        right: border.right + padding.right,
        bottom: border.bottom + padding.bottom,
      }
    } else {
      this.inset = border
      // 边距跟里面的正文对齐：选中的是外层容器时，边距常常在内层元素上
      const outer = target.getBoundingClientRect()
      const gap = Math.min(this.source.getBoundingClientRect().left - outer.left - border.left, outer.width / 4)
      const side = Math.max(gap, padding.left)
      this.pad = {
        left: side,
        top: outer.height > 80 ? Math.max(Math.min(side, 12), padding.top) : padding.top,
        right: Math.max(Math.min(side, 24), padding.right),
        bottom: padding.bottom,
      }
      this.box.classList.add('clickable')
      this.box.addEventListener('click', () => events.onTurn(1))
      this.box.addEventListener('contextmenu', (e) => {
        // 按住 Shift 时照常弹出浏览器菜单
        if (e.shiftKey) return
        e.preventDefault()
        events.onTurn(-1)
      })
      // 不冒泡给网页，避免触发它的点击处理
      for (const type of ['click', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'dblclick', 'contextmenu'] as const) {
        this.box.addEventListener(type, (e) => {
          e.stopPropagation()
          if (type === 'mousedown') e.preventDefault()
        })
      }
    }

    this.box.className = `box ${this.box.className}`
    this.textEl.className = 'text'
    this.box.append(this.textEl)
    this.layer.root.append(this.box)
    this.applyStyle()
    this.layer.show()
    this.frame()
  }

  destroy(): void {
    clearTimeout(this.resizeTimer)
    this.layer.remove()
  }

  private lineHeight = 0

  /** 沿用网页的字体；设置里指定了字号、颜色时用设置的 */
  private applyStyle(): void {
    const { fontSize } = this.view.settings
    const cs = getComputedStyle(this.source)
    const s = this.textEl.style
    for (const p of ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'letterSpacing', 'lineHeight'] as const) s[p] = cs[p]
    if (fontSize > 0) {
      s.fontSize = `${fontSize}px`
      s.lineHeight = '1.6'
    }
    this.applyColors()
    this.lineHeight = parseFloat(s.lineHeight) || parseFloat(s.fontSize) * 1.4
    this.size = this.geometry = ''
  }

  /** 网页的颜色会变：输入框获得焦点时渐变、切换深浅色 */
  private applyColors(): void {
    if (!this.source.isConnected) this.source = textSource(this.target)
    const { color } = this.view.settings
    const bg = backgroundOf(this.source)
    this.box.style.backgroundColor = bg.color
    this.box.style.backgroundImage = bg.layers.map((c) => `linear-gradient(${c}, ${c})`).join(', ')
    // 输入框里像占位提示一样用浅色
    const field = this.mode === 'input' && this.target.matches('input, textarea')
    this.textEl.style.color = color || getComputedStyle(this.source, field ? '::placeholder' : undefined).color
    this.textEl.style.opacity = this.mode === 'input' && !field && !color ? '0.55' : ''
  }

  update(view: View): void {
    const old = this.view
    this.view = view
    if (JSON.stringify(view.settings) !== JSON.stringify(old.settings)) {
      this.starts = []
      this.applyStyle()
      this.frame()
    } else {
      if (view.text !== old.text || view.chapterTitle !== old.chapterTitle) this.starts = []
      this.render()
    }
  }

  /** 每帧调用：元素移动、改变大小时跟上 */
  frame(): void {
    const r = this.target.getBoundingClientRect()
    const left = r.left + this.inset.left
    const top = r.top + this.inset.top
    const width = Math.max(0, r.right - this.inset.right - left)
    const height = Math.max(0, r.bottom - this.inset.bottom - top)
    // 被滚动区域裁掉的部分不显示
    let [cl, ct, cr, cb] = [left, top, left + width, top + height]
    for (const c of this.clips) {
      const b = c.getBoundingClientRect()
      cl = Math.max(cl, b.left)
      ct = Math.max(ct, b.top)
      cr = Math.min(cr, b.right)
      cb = Math.min(cb, b.bottom)
    }
    const now = performance.now()
    if (now - this.watchedAt > WATCH_MS) {
      this.watchedAt = now
      this.applyColors()
      this.covers = findCovers(this.target, this.layer.element, { left: cl, top: ct, right: cr, bottom: cb }, this.mode === 'input')
    }
    const covers = this.covers === 'all' ? [] : this.covers.map((c) => c.getBoundingClientRect())
    const key = [left, top, width, height, cl, ct, cr, cb, innerHeight, this.covers === 'all', ...covers.flatMap((c) => [c.left, c.top, c.right, c.bottom])].join()
    if (key === this.geometry) return
    this.geometry = key

    const free: Rect[] =
      cr > cl && cb > ct && this.covers !== 'all' ? subtract({ left: cl, top: ct, right: cr, bottom: cb }, covers) : []
    const visible = width > 0 && height > 0 && free.length > 0
    this.box.style.visibility = visible ? 'visible' : 'hidden'
    Object.assign(this.box.style, {
      left: `${left}px`,
      top: `${top}px`,
      width: `${width}px`,
      height: `${height}px`,
      clipPath: `path("${free.map((f) => `M${f.left - left} ${f.top - top}H${f.right - left}V${f.bottom - top}H${f.left - left}Z`).join('')}")`,
    })
    // 看不见时（折叠、隐藏）不重新分页，等再显示出来
    if (width <= 0 || height <= 0) return
    // 元素比窗口或所在的滚动区域高时，文字只占看得见的高度，并且跟着滚动停在看得见的地方
    const { pad } = this
    const shown = Math.min(height, Math.round(innerHeight * 0.8), ...this.clips.map((c) => c.clientHeight))
    // 固定在顶部的导航栏：文字停在它下面
    const headers = covers.filter((c) => c.top <= 0 && c.bottom < innerHeight / 3 && c.right - c.left > width / 2).map((c) => c.bottom + 8)
    const edge = Math.max(shown < innerHeight * 0.8 ? 0 : 16, ...this.clips.map((c) => c.getBoundingClientRect().top + c.clientTop), ...headers)
    const stick = height > shown ? Math.max(0, Math.min(height - shown, edge - top)) : 0
    this.textEl.style.top = `${stick + pad.top}px`
    const textWidth = Math.max(0, width - pad.left - pad.right)
    const textHeight = Math.max(0, shown - pad.top - pad.bottom)
    const size = `${textWidth}/${textHeight}`
    if (size === this.size) return
    this.size = size
    this.single = this.target instanceof HTMLInputElement || textHeight < this.lineHeight * 2
    this.textEl.classList.toggle('single', this.single)
    Object.assign(this.textEl.style, {
      left: `${pad.left}px`,
      width: `${textWidth}px`,
      height: `${textHeight}px`,
      lineHeight: this.single ? `${textHeight}px` : `${this.lineHeight}px`,
    })
    if (this.starts.length) this.resized()
    else this.render()
  }

  /** 大小变了：先只重排当前页，开头不变；停止变化后再以它为准给整章重新分页 */
  private resized(): void {
    const { text, settings } = this.view
    if (text) {
      const end = pageEnd(text, this.start, this.fits, settings.maxChars)
      this.textEl.textContent = this.label(this.start, end, this.pageNumber)
    }
    clearTimeout(this.resizeTimer)
    this.resizeTimer = setTimeout(() => this.repaginate(this.start), REPAGINATE_DELAY_MS)
  }

  /** 给整章分页。anchor 为要保持不动的页的开头，不指定时从章节开头分起 */
  private repaginate(anchor?: number): void {
    clearTimeout(this.resizeTimer)
    this.resizeTimer = undefined
    const { text, offset, settings } = this.view
    if (!text) return
    const from = anchor ?? 0
    // 页码的位数按第一页的字数估计，“8”是最宽的数字
    this.reserved = '88/88'
    const perPage = pageEnd(text, from, this.fits, settings.maxChars) - from
    const digits = '8'.repeat(String(Math.ceil((text.length / Math.max(1, perPage)) * 1.2)).length)
    this.reserved = `${digits}/${digits}`
    this.starts = paginate(text, from, this.fits, settings.maxChars)
    // 换了大小不同的位置，读到的地方在某一页中间：改为以它为一页的开头，不重复显示前面的内容
    // （保存的进度是比例，换算回来可能差一两个字）
    if (anchor === undefined && offset < text.length && offset - this.starts[pageAt(this.starts, offset)] > 2) {
      this.starts = paginate(text, offset, this.fits, settings.maxChars)
    }
    this.render()
  }

  private get pageNumber(): string {
    return `${this.page + 1}/${this.starts.length}`
  }

  /** 一页的文字：不分段，连续铺满。末尾是 当前页/本章总页数 */
  private label(start: number, end: number, pageNumber: string): string {
    const { text, chapterTitle, settings } = this.view
    const head = start === 0 && chapterTitle ? `【${chapterTitle}】` : ''
    const tail = settings.showProgress ? ` ·${pageNumber}` : ''
    return head + text.slice(start, end).trim().replace(/\s+/g, ' ') + tail
  }

  private readonly fits: Fits = (start, end) => {
    const el = this.textEl
    el.textContent = this.label(start, end, this.reserved)
    return this.single ? el.scrollWidth <= el.clientWidth : el.scrollHeight <= el.clientHeight + 1
  }

  private render(): void {
    const { book, text, offset, loading, error } = this.view
    if (!text) {
      this.starts = []
      this.start = this.page = 0
      this.textEl.textContent = error || (loading || book ? '加载中…' : '请先在插件侧边栏打开一本书')
      return
    }
    if (!this.starts.length) return this.repaginate()
    this.page = pageAt(this.starts, offset)
    this.start = this.starts[this.page]
    this.textEl.textContent = this.label(this.start, this.starts[this.page + 1] ?? text.length, this.pageNumber)
  }

  /** 下一页 / 上一页的开头；超出本章时返回 null */
  turn(dir: 1 | -1): number | null {
    if (this.resizeTimer) this.repaginate(this.start)
    return this.starts[this.page + dir] ?? null
  }

  /** 窗口坐标是否落在浮层上 */
  contains(x: number, y: number): boolean {
    const r = this.box.getBoundingClientRect()
    return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom
  }

  /** 当前段/本章总段数；还没有分页时为空 */
  get progress(): string {
    return this.view.text && this.starts.length ? this.pageNumber : ''
  }

  /** 当前页的开头（显示最后一页时由浮层的大小决定） */
  get pageOffset(): number {
    return this.start
  }
}
