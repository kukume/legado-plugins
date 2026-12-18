import { send, type Push, type TabAction } from '../shared/messages.ts'
import type { Mode, View } from '../shared/types.ts'
import { focusedElement, isEmptyField, selectorOf, textField } from './dom.ts'
import { hasRoom, Overlay } from './overlay.ts'
import { cancelPick, pickElement, pickerKey } from './picker.ts'
import { hideToast, toast } from './toast.ts'

/** 滚轮攒够这么多像素翻一段（鼠标滚轮一格约 100） */
const WHEEL_STEP = 40
/** 滚轮停下这么久之后，才能再翻下一段 */
const WHEEL_IDLE_MS = 250

class Controller {
  private on = false
  private view: View | null = null
  private mode: Mode = 'input'
  private selector = ''
  private overlay: Overlay | null = null
  /** 用户开始输入后隐藏，直到再次点击输入框 */
  private typed = false
  private picking = false
  private lastSearch = 0
  /** 离开标签页超过一会儿再回来时，重新向后台取一次状态 */
  private hiddenAt = 0

  async init(): Promise<void> {
    const hello = await send({ type: 'hello' })
    this.receive(hello.view)
    this.selector = hello.selector
    if (hello.autoShow && !this.on) this.turnOn(false)
  }

  receive(view: View): void {
    this.view = view
    if (view.settings.mode !== this.mode) {
      this.mode = view.settings.mode
      cancelPick()
      this.detach()
      // 切换模式会通知所有标签页，这里不能让用户选位置；正在看的标签页由 locate 处理
      if (this.on) this.begin(false)
    }
    this.overlay?.update(view)
    this.settleLastPage()
  }

  /** 刚注入时先向后台取到设置（模式等）再执行操作 */
  ready: Promise<void> = Promise.resolve()

  async action(action: TabAction): Promise<void> {
    await this.ready
    if (action.startsWith('key:')) return pickerKey(action.slice(4))
    switch (action) {
      case 'toggle':
        // 在别的标签页切换了模式、这里还没有位置：不是要关闭，而是要选位置
        if (this.on && this.mode === 'element' && !this.overlay && !this.picking) this.begin(true)
        else if (this.on) this.turnOff()
        else await this.open()
        return
      case 'show':
        if (!this.on) await this.open()
        else this.locate()
        return
      case 'locate':
        return this.locate()
      case 'pick':
        if (!this.on) {
          this.on = true
          void send({ type: 'shown', on: true })
          this.loop()
        }
        this.detach()
        await this.pick()
        return
      case 'next':
        return this.turn(1)
      case 'prev':
        return this.turn(-1)
    }
  }

  private async open(): Promise<void> {
    const hello = await send({ type: 'hello' })
    this.mode = hello.view.settings.mode
    this.selector = hello.selector
    this.receive(hello.view)
    this.turnOn(true)
  }

  /** byUser：用户主动打开的，找不到位置时可以提示或让用户点选；自动显示时不打扰 */
  private turnOn(byUser: boolean): void {
    if (this.on) return
    this.on = true
    if (byUser) void send({ type: 'shown', on: true })
    this.begin(byUser)
    this.loop()
  }

  /** 上次告诉后台的浮层状态 */
  private reported = 'null'

  /** 告诉后台这个标签页的浮层状态：侧边栏据此收起正文 */
  private report(force = false): void {
    const state = this.on ? { page: this.overlay?.progress ?? '', picking: this.picking } : null
    const key = JSON.stringify(state)
    if (key === this.reported && !force) return
    this.reported = key
    send({ type: 'overlay', state }).catch(() => {})
  }

  private turnOff(): void {
    this.on = false
    this.report()
    cancelPick()
    hideToast()
    this.detach()
    void send({ type: 'shown', on: false })
  }

  private locate(): void {
    if (this.on && !this.overlay && !this.picking) this.begin(true)
  }

  private begin(byUser: boolean): void {
    if (this.mode === 'input') {
      this.typed = false
      this.attachFocused()
      if (!this.overlay && byUser) toast('点一下空的输入框开始')
      return
    }
    this.findTarget()
    if (!this.overlay && byUser) void this.pick()
  }

  private async pick(hint = ''): Promise<void> {
    if (this.mode !== 'element') return toast('当前是输入框模式，切换到网页元素模式后再选取')
    hideToast()
    if (hint) toast(hint)
    this.picking = true
    const el = await pickElement()
    this.picking = false
    if (!this.on || this.mode !== 'element') return
    if (!(el instanceof HTMLElement)) {
      // 取消选取：之前也没有选过时就关掉，不留一个看不见的“开启”状态
      this.findTarget()
      if (!this.overlay) this.turnOff()
      return
    }
    if (!hasRoom(el, this.mode)) return this.pick('这里太小，放不下文字，换一个大一点的位置')
    this.selector = selectorOf(el)
    void send({ type: 'saveTarget', selector: this.selector })
    this.attach(el)
  }

  private findTarget(): void {
    if (!this.selector || this.picking) return
    const el = document.querySelector(this.selector)
    if (el instanceof HTMLElement && hasRoom(el, this.mode)) this.attach(el)
  }

  private attachFocused(): void {
    const field = textField(focusedElement())
    if (field && isEmptyField(field) && hasRoom(field, this.mode)) this.attach(field)
  }

  private attach(target: HTMLElement): void {
    if (!this.view || this.overlay?.target === target) return
    this.detach()
    hideToast()
    this.overlay = new Overlay(target, this.mode, this.view, { onTurn: (dir) => this.turn(dir) })
    this.settleLastPage()
  }

  private detach(): void {
    this.overlay?.destroy()
    this.overlay = null
  }

  /** 往回翻到上一章时后台不知道最后一页从哪里开始，由正在看的标签页告诉它 */
  private settleLastPage(): void {
    const v = this.view
    if (!this.overlay || !v?.text || v.offset < v.text.length || document.hidden) return
    this.moveTo(this.overlay.pageOffset)
  }

  private moveTo(offset: number): void {
    if (!this.view) return
    this.view = { ...this.view, offset }
    this.overlay?.update(this.view)
    void send({ type: 'move', offset })
  }

  private turn(dir: 1 | -1): void {
    const v = this.view
    if (!this.on || !this.overlay || !v || v.loading) return
    if (!v.text) {
      if (v.error) void send({ type: 'retry' })
      return
    }
    const offset = this.overlay.turn(dir)
    if (offset !== null) return this.moveTo(offset)
    if (v.index + dir < 0 || v.index + dir >= v.total) {
      this.overlay.update(v)
      return toast(dir > 0 ? '已经是最后一章' : '已经是第一章')
    }
    void send({ type: 'chapter', delta: dir })
  }

  private looping = false
  private readonly loop = (): void => {
    if (this.looping) return
    this.looping = true
    const tick = () => {
      // 插件被更新或卸载后，旧的内容脚本清理掉自己
      if (!chrome.runtime?.id) return this.dispose()
      if (!this.on) {
        this.looping = false
        return
      }
      this.frame()
      this.report()
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  }

  private frame(): void {
    const o = this.overlay
    if (o) {
      // 有了内容（自己输入、粘贴、网站填入）就让开
      if (!o.target.isConnected || (this.mode === 'input' && !isEmptyField(o.target))) this.detach()
      else o.frame()
    } else if (this.mode === 'element' && performance.now() - this.lastSearch > 1000) {
      // 单页应用重新渲染后，找回同一个位置的新元素
      this.lastSearch = performance.now()
      this.findTarget()
    }
  }

  // ---------- 网页事件 ----------

  onFocus(): void {
    if (!this.on || this.mode !== 'input') return
    this.typed = false
    this.attachFocused()
  }

  /**
   * 输入框模式下浮层不接收鼠标（否则点不到输入框，弹窗里的输入框也收不到），由这里判断是否点在文字上。
   * 按下时文字已经显示才翻页：第一次点进输入框只是让文字显示出来
   */
  private pressed = false

  private hits(e: MouseEvent): boolean {
    const o = this.overlay
    return this.on && this.mode === 'input' && !!o && e.composedPath().includes(o.target) && o.contains(e.clientX, e.clientY)
  }

  onMouseDown(e: MouseEvent): void {
    this.pressed = this.hits(e)
  }

  onClick(e: MouseEvent): void {
    // detail 为 0 是键盘或脚本触发的
    if (this.pressed && e.detail > 0 && this.hits(e)) this.turn(1)
    else this.onFocus()
  }

  onContextMenu(e: MouseEvent): void {
    // 按住 Shift 时照常弹出浏览器菜单
    if (!this.pressed || e.shiftKey || !this.hits(e)) return
    e.preventDefault()
    e.stopImmediatePropagation()
    this.turn(-1)
  }

  // ---------- 不用把鼠标移到浮层上的翻页 ----------

  /** 滚轮累计的距离：触控板一次只滚一点，攒够了才翻 */
  private wheelSum = 0
  /** 翻过一页后，滚轮停下来之前不再翻：滚得再快一次也只翻一段 */
  private wheelLocked = false
  private wheelTimer: ReturnType<typeof setTimeout> | undefined
  /** 用 Alt+滚轮翻过页：松开 Alt 时不让浏览器把它当成单独按了 Alt（Windows 上会聚焦菜单） */
  private altUsed = false

  private canTurn(): boolean {
    return this.on && !!this.overlay && !this.picking && !!this.view
  }

  onWheel(e: WheelEvent): void {
    if (!e.altKey || e.ctrlKey || e.metaKey || !this.canTurn() || !this.view!.settings.wheelPaging) return
    e.preventDefault()
    e.stopImmediatePropagation()
    this.altUsed = true
    clearTimeout(this.wheelTimer)
    this.wheelTimer = setTimeout(() => {
      this.wheelSum = 0
      this.wheelLocked = false
    }, WHEEL_IDLE_MS)
    if (this.wheelLocked) return
    // 按行、按页滚动的鼠标换算成像素
    const scale = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : e.deltaMode === WheelEvent.DOM_DELTA_PAGE ? innerHeight : 1
    const delta = (e.deltaY || e.deltaX) * scale
    // 换了方向从头算
    if (Math.sign(delta) !== Math.sign(this.wheelSum)) this.wheelSum = 0
    this.wheelSum += delta
    if (Math.abs(this.wheelSum) < WHEEL_STEP) return
    this.wheelLocked = true
    this.turn(this.wheelSum > 0 ? 1 : -1)
  }

  onAltUp(e: KeyboardEvent): void {
    if (e.key !== 'Alt' || !this.altUsed) return
    this.altUsed = false
    e.preventDefault()
  }

  /** 侧键：3 是后退，4 是前进 */
  private sideButton(e: MouseEvent): 1 | -1 | 0 {
    if ((e.button !== 3 && e.button !== 4) || !this.canTurn() || !this.view!.settings.sideButtons) return 0
    return e.button === 4 ? 1 : -1
  }

  /** 按下、松开都要拦下：浏览器在松开时前进、后退网页 */
  onSideButton(e: MouseEvent): void {
    const dir = this.sideButton(e)
    if (!dir) return
    e.preventDefault()
    e.stopImmediatePropagation()
    if (e.type === 'mouseup') this.turn(dir)
  }

  onBlur(): void {
    if (this.mode !== 'input' || !this.overlay) return
    setTimeout(() => {
      // 切到别的窗口、点侧边栏时焦点还在这个输入框上，保持显示
      if (this.overlay && document.hasFocus() && textField(focusedElement()) !== this.overlay.target) this.detach()
    })
  }

  onType(): void {
    if (this.mode !== 'input' || this.typed) return
    this.typed = true
    this.detach()
  }

  onVisibility(): void {
    if (document.hidden) {
      this.hiddenAt = Date.now()
    } else if (this.on && Date.now() - this.hiddenAt > 30_000) {
      void send({ type: 'hello' }).then((h) => this.receive(h.view), () => {})
    }
  }

  private readonly listeners = new AbortController()

  listen(): void {
    const opts = { capture: true, passive: true, signal: this.listeners.signal }
    window.addEventListener('focusin', () => this.onFocus(), opts)
    window.addEventListener('mousedown', (e) => this.onMouseDown(e), opts)
    const active = { ...opts, passive: false }
    window.addEventListener('wheel', (e) => this.onWheel(e), active)
    window.addEventListener('keyup', (e) => this.onAltUp(e), active)
    for (const type of ['mousedown', 'mouseup', 'auxclick'] as const) {
      window.addEventListener(type, (e) => this.onSideButton(e), active)
    }
    window.addEventListener('click', (e) => this.onClick(e), opts)
    window.addEventListener('contextmenu', (e) => this.onContextMenu(e), { ...opts, passive: false })
    window.addEventListener('focusout', () => this.onBlur(), opts)
    window.addEventListener('beforeinput', () => this.onType(), opts)
    window.addEventListener('compositionstart', () => this.onType(), opts)
    document.addEventListener('visibilitychange', () => this.onVisibility(), opts)
    // 离开网页时后台会清掉这个标签页的状态；从往返缓存回来时再告诉它一次
    window.addEventListener('pageshow', (e) => e.persisted && this.report(true), opts)
  }

  private dispose(): void {
    this.on = false
    this.listeners.abort()
    cancelPick()
    hideToast()
    this.detach()
  }
}

// 同一个页面可能注入两次（自动显示的网站上又按了快捷键）
const scope = globalThis as { __legado?: Controller }
if (!scope.__legado) {
  const controller = new Controller()
  scope.__legado = controller
  controller.listen()
  chrome.runtime.onMessage.addListener((push: Push) => {
    if (push.type === 'view') controller.receive(push.view)
    else if (push.type === 'action') void controller.action(push.action).catch(() => toast('插件已更新，请刷新网页'))
  })
  controller.ready = controller.init().catch(() => {})
}
