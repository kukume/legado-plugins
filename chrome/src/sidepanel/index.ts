import { watchProgress } from '../shared/api.ts'
import { send, type Overlays, type Push, type TabAction } from '../shared/messages.ts'
import { offsetToPos, posToOffset } from '../shared/paging.ts'
import { normalizeAddress, originPattern } from '../shared/settings.ts'
import type { Book, Mode, Settings, View } from '../shared/types.ts'

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const main = document.querySelector('main')!
const form = $<HTMLFormElement>('settings')

type Page = 'shelf' | 'reader' | 'toc' | 'settings'
let page: Page = 'shelf'
let view: View | null = null
let books: Book[] = []
let configured = false

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e))

function showMessage(id: string, text: string, error = false): void {
  const el = $(id)
  el.hidden = !text
  el.textContent = text
  el.classList.toggle('error', error)
}

// ---------- 页面切换 ----------

function go(next: Page): void {
  page = next
  for (const id of ['shelf', 'reader', 'toc', 'settings']) $(id).hidden = id !== next
  $('back').hidden = next === 'shelf' || (next === 'settings' && !configured)
  $('back').title = next === 'toc' ? '返回正文' : '返回书架'
  $('refresh').hidden = next !== 'shelf'
  $('toc-button').hidden = next !== 'reader'
  $('settings-button').hidden = next === 'settings'
  $('overlay-bar').hidden = next === 'settings' || !configured
  $('title').textContent = next === 'settings' ? '设置' : next === 'shelf' ? '书架' : view?.book?.name || '加载中…'
  main.scrollTop = 0
}

$('back').addEventListener('click', () => {
  if (page === 'toc') {
    go('reader')
    scrollToOffset()
  } else {
    go('shelf')
    void loadShelf()
  }
})
$('settings-button').addEventListener('click', () => void openSettings())

// ---------- 书架 ----------

async function loadShelf(): Promise<void> {
  if (!books.length) showMessage('shelf-message', '加载中…')
  try {
    books = await send({ type: 'shelf' })
    showMessage('shelf-message', books.length ? '' : '书架上还没有文字书，先在阅读 Web 里添加')
  } catch (e) {
    showMessage('shelf-message', messageOf(e), true)
  }
  renderShelf()
}

function listButton(title: string, sub: string, onClick: () => void): HTMLLIElement {
  const li = document.createElement('li')
  const button = document.createElement('button')
  button.append(title)
  if (sub) {
    const small = document.createElement('small')
    small.textContent = sub
    button.append(small)
  }
  button.addEventListener('click', onClick)
  li.append(button)
  return li
}

function renderShelf(): void {
  const q = $<HTMLInputElement>('filter').value.trim().toLowerCase()
  $('books').replaceChildren(
    ...books
      .filter((b) => !q || b.name.toLowerCase().includes(q) || b.author.toLowerCase().includes(q))
      .map((b) => {
        const li = listButton(b.name, [b.author, b.durChapterTitle && `读到 ${b.durChapterTitle}`].filter(Boolean).join(' · '), () => void openBook(b))
        if (b.id === view?.book?.id) li.firstElementChild!.setAttribute('aria-current', 'true')
        return li
      }),
  )
}

async function openBook(book: Book): Promise<void> {
  go('reader')
  $('title').textContent = book.name
  // 已经打开的书接着读，不重新加载
  if (view?.book?.id === book.id && view.text) return renderReader()
  await send({ type: 'openBook', id: book.id })
}

$('refresh').addEventListener('click', () => void loadShelf())
$('filter').addEventListener('input', renderShelf)

// ---------- 正文 ----------

let renderedText = ''
/** 程序设置的滚动位置：它引起的 scroll 事件不算用户滚动 */
let expectedScroll = -1

function renderReader(): void {
  if (!view) return
  if (page === 'reader' && view.book?.name) $('title').textContent = view.book.name
  $('chapter-title').textContent = view.chapterTitle
  showMessage('reader-message', view.error || (view.loading ? '加载中…' : ''), !!view.error)
  $('retry').hidden = !view.error
  $<HTMLButtonElement>('prev-chapter').disabled = view.loading || view.index <= 0
  $<HTMLButtonElement>('next-chapter').disabled = view.loading || view.index >= view.total - 1
  if (view.text !== renderedText) {
    renderedText = view.text
    $('content').replaceChildren(
      ...view.text
        .split('\n')
        .filter((l) => l.trim())
        .map((l) => {
          const p = document.createElement('p')
          p.textContent = l.trim()
          return p
        }),
    )
  }
  scrollToOffset()
}

/** 按比例定位，与网页版的章内位置含义相同：视口顶部在正文中的位置 */
function scrollToOffset(): void {
  if (page !== 'reader' || !view?.text) return
  const content = $('content')
  const pos = offsetToPos(view.text, view.offset)
  main.scrollTop = pos === 0 ? 0 : content.offsetTop - main.offsetTop + (pos / 10000) * content.offsetHeight
  expectedScroll = main.scrollTop
}

/**
 * 只有用户自己滚动才改变阅读位置。侧边栏打开、拖动宽度时正文重新换行，浏览器也会移动滚动位置，
 * 不能当成用户在阅读，否则网页浮层里的文字会跟着跳走
 */
let userScrollAt = 0
let draggingScrollbar = false
const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '])
const userScrolled = () => (userScrollAt = Date.now())
main.addEventListener('wheel', userScrolled, { passive: true })
main.addEventListener('touchmove', userScrolled, { passive: true })
window.addEventListener('keydown', (e) => SCROLL_KEYS.has(e.key) && userScrolled())
// 按在滚动条上时，事件的目标是滚动区域本身
main.addEventListener('pointerdown', (e) => (draggingScrollbar = e.target === main))
window.addEventListener('pointerup', () => {
  if (draggingScrollbar) userScrolled()
  draggingScrollbar = false
})

let scrollTimer: ReturnType<typeof setTimeout> | undefined
main.addEventListener('scroll', () => {
  if (page !== 'reader' || !view?.text || Math.abs(main.scrollTop - expectedScroll) < 2) return
  if (!draggingScrollbar && Date.now() - userScrollAt > 500) return
  // 惯性滚动、平滑滚动期间没有新的输入事件，跟着滚动延续
  if (!draggingScrollbar) userScrolled()
  expectedScroll = -1
  clearTimeout(scrollTimer)
  scrollTimer = setTimeout(() => {
    scrollTimer = undefined
    if (page !== 'reader' || !view?.text) return
    const content = $('content')
    const pos = ((main.scrollTop - (content.offsetTop - main.offsetTop)) / content.offsetHeight) * 10000
    view.offset = posToOffset(view.text, pos)
    void send({ type: 'move', offset: view.offset })
  }, 300)
})

// 尺寸变了：重新对齐到原来的阅读位置
new ResizeObserver(() => {
  if (!scrollTimer) scrollToOffset()
}).observe(main)

$('retry').addEventListener('click', () => void send({ type: 'retry' }))
$('prev-chapter').addEventListener('click', () => view && void send({ type: 'openChapter', index: view.index - 1 }))
$('next-chapter').addEventListener('click', () => view && void send({ type: 'openChapter', index: view.index + 1 }))

$('toc-button').addEventListener('click', async () => {
  const titles = await send({ type: 'chapters' })
  $('chapters').replaceChildren(
    ...titles.map((t, i) => {
      const li = listButton(t, '', () => {
        go('reader')
        void send({ type: 'openChapter', index: i })
      })
      if (i === view?.index) li.firstElementChild!.setAttribute('aria-current', 'true')
      return li
    }),
  )
  go('toc')
  $('chapters').querySelector('[aria-current]')?.scrollIntoView({ block: 'center' })
})

// ---------- 浮层 ----------

const currentTab = async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0] as chrome.tabs.Tab | undefined

async function runInTab(action: TabAction): Promise<void> {
  const tab = await currentTab()
  if (tab?.id === undefined) return
  try {
    await send({ type: 'tab', tabId: tab.id, action })
    showMessage('overlay-message', '')
  } catch (e) {
    showMessage('overlay-message', messageOf(e), true)
  }
}

$('toggle').addEventListener('click', () => void runInTab('toggle'))
$('pick').addEventListener('click', async () => {
  if (view?.settings.mode !== 'element') await send({ type: 'saveSettings', settings: { mode: 'element' } })
  await runInTab('pick')
})
for (const radio of document.querySelectorAll<HTMLInputElement>('input[name=mode]')) {
  radio.addEventListener('change', async () => {
    await send({ type: 'saveSettings', settings: { mode: radio.value as Mode } })
    await runInTab('locate')
  })
}

/** 没有权限的网页读不到网址，只有用户用过插件或授权过的网页才显示这个选项 */
async function refreshAutoSite(): Promise<void> {
  const url = (await currentTab())?.url
  const usable = !!url && /^https?:/.test(url)
  $('auto-label').hidden = !usable
  if (!usable) return
  const { autoSites } = await send({ type: 'getSettings' })
  $<HTMLInputElement>('auto').checked = autoSites.includes(originPattern(url))
}
chrome.tabs.onActivated.addListener(() => {
  showMessage('overlay-message', '')
  void refreshAutoSite()
})
chrome.tabs.onUpdated.addListener((_id, change) => {
  if (change.status === 'complete') void refreshAutoSite()
})

$<HTMLInputElement>('auto').addEventListener('change', async (e) => {
  const box = e.target as HTMLInputElement
  const on = box.checked
  try {
    const url = (await currentTab())?.url
    if (!url) throw new Error('读不到这个网页的地址')
    if (on && !(await chrome.permissions.request({ origins: [originPattern(url)] }))) {
      box.checked = false
      return
    }
    await send({ type: 'autoSite', url, on })
    if (on) await runInTab('show')
  } catch (err) {
    box.checked = !on
    showMessage('overlay-message', messageOf(err), true)
  }
})

// ---------- 浮层显示时收起正文 ----------

/** 浮层和侧边栏同时显示一样的文字没有必要，也不够低调；用户可以选择仍然显示 */
const PANEL_TEXT_KEY = 'panelText'
let overlays: Overlays = {}
let activeTabId: number | undefined
const windowId = chrome.windows.getCurrent().then((w) => w.id)

const panelText = $<HTMLInputElement>('panel-text')
panelText.checked = localStorage.getItem(PANEL_TEXT_KEY) === '1'
panelText.addEventListener('change', () => {
  localStorage.setItem(PANEL_TEXT_KEY, panelText.checked ? '1' : '0')
  renderCard()
})
$('cancel-pick').addEventListener('click', () => void runInTab('key:Escape'))
/** 点“选取位置”后焦点留在侧边栏，网页收不到按键：选取期间把这几个键转发给网页 */
const PICK_KEYS = new Set(['Escape', 'Enter', 'ArrowUp', 'ArrowDown'])
window.addEventListener(
  'keydown',
  (e) => {
    const state = activeTabId === undefined ? undefined : overlays[activeTabId]
    if (!state?.picking || !PICK_KEYS.has(e.key) || e.isComposing) return
    // 焦点在“取消选取”按钮上时 Enter 照常按下按钮
    if (e.key === 'Enter' && e.target instanceof HTMLButtonElement) return
    e.preventDefault()
    e.stopImmediatePropagation()
    void runInTab(`key:${e.key}` as TabAction)
  },
  true,
)
$('prev-page').addEventListener('click', () => void runInTab('prev'))
$('next-page').addEventListener('click', () => void runInTab('next'))

/** 侧边栏所在窗口里正在看的标签页开着浮层时，显示卡片；没有勾选时收起正文 */
function renderCard(): void {
  const state = activeTabId === undefined ? undefined : overlays[activeTabId]
  const card = $('overlay-card')
  const wasHidden = $('content').hidden
  $('picking').hidden = !state?.picking
  // 按当前标签页的实际状态：开着就是“隐藏”，没开就是“显示”
  $('toggle').textContent = state ? '隐藏浮层' : '显示浮层'
  $('toggle').setAttribute('aria-pressed', String(!!state))
  card.hidden = !state || !view?.book
  $('content').hidden = !card.hidden && !panelText.checked
  if (state) {
    $('overlay-progress').textContent = state.page
      ? `第 ${state.page.replace('/', ' / ')} 段`
      : view?.settings.mode === 'element'
        ? '还没有选好显示的位置'
        : '点一下网页里的输入框开始'
  }
  // 正文重新显示：回到阅读位置
  if (wasHidden && !$('content').hidden) scrollToOffset()
}

async function refreshActiveTab(): Promise<void> {
  activeTabId = (await currentTab())?.id
  renderCard()
}

chrome.tabs.onActivated.addListener(async (info) => {
  if (info.windowId !== (await windowId)) return
  activeTabId = info.tabId
  renderCard()
})

// ---------- 设置 ----------

async function openSettings(): Promise<void> {
  const { settings } = await send({ type: 'getSettings' })
  for (const [key, value] of Object.entries(settings)) {
    const input = form.elements.namedItem(key)
    if (!(input instanceof HTMLInputElement)) continue
    if (input.type === 'checkbox') input.checked = value as boolean
    else input.value = String(value)
  }
  const commands = await chrome.commands.getAll()
  $('shortcuts').replaceChildren(
    ...commands
      .filter((c) => c.description)
      .flatMap((c) => {
        const dt = document.createElement('dt')
        dt.textContent = c.description!
        const dd = document.createElement('dd')
        dd.textContent = c.shortcut || '未设置'
        return [dt, dd]
      }),
  )
  showMessage('settings-message', '')
  go('settings')
}

const clamp = (v: unknown, max: number) => Math.max(0, Math.min(max, Math.trunc(Number(v)) || 0))

form.addEventListener('submit', async (e) => {
  e.preventDefault()
  const data = new FormData(form)
  const address = normalizeAddress(String(data.get('address')))
  const apiKey = String(data.get('apiKey')).trim()
  const color = String(data.get('color')).trim()
  if (!address || !apiKey) return showMessage('settings-message', '请填写有效的服务器地址和 API Key', true)
  if (color && !CSS.supports('color', color)) return showMessage('settings-message', '文字颜色无效，例如 #888888', true)
  try {
    // 浏览器只允许在用户操作后的几秒内询问权限，所以放在其他请求之前
    if (!(await chrome.permissions.request({ origins: [originPattern(address)] }))) {
      return showMessage('settings-message', '需要允许访问这个服务器才能读取书架', true)
    }
    const settings: Partial<Settings> = {
      address,
      apiKey,
      color,
      maxChars: clamp(data.get('maxChars'), 5000),
      fontSize: clamp(data.get('fontSize'), 72),
      showProgress: data.has('showProgress'),
      wheelPaging: data.has('wheelPaging'),
      sideButtons: data.has('sideButtons'),
    }
    await send({ type: 'saveSettings', settings })
    showMessage('settings-message', '正在连接…')
    books = await send({ type: 'shelf' })
    configured = true
    showMessage('shelf-message', books.length ? '' : '书架上还没有文字书，先在阅读 Web 里添加')
    renderShelf()
    go('shelf')
    void followOthers()
    void refreshAutoSite()
  } catch (err) {
    showMessage('settings-message', messageOf(err), true)
  }
})

$('edit-shortcuts').addEventListener('click', () => void chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }))

// ---------- 同步 ----------

let stream: AbortController | undefined
/** 侧边栏打开期间实时跟随其他端的进度（后台脚本会被 Chrome 休眠，不能一直保持连接） */
async function followOthers(): Promise<void> {
  stream?.abort()
  stream = new AbortController()
  const { settings, clientId } = await send({ type: 'getSettings' })
  if (!settings.address || !settings.apiKey) return
  void watchProgress({ ...settings, clientId }, (progress) => void send({ type: 'remote', progress }), stream.signal)
}

function receive(next: View, origin: string): void {
  view = next
  for (const radio of document.querySelectorAll<HTMLInputElement>('input[name=mode]')) radio.checked = radio.value === next.settings.mode
  // 自己滚动引起的推送不用再处理，否则会打断正在进行的滚动
  if (origin !== 'panel') renderReader()
  renderCard()
}

chrome.runtime.onMessage.addListener((push: Push) => {
  if (push.type === 'view') receive(push.view, push.origin)
  else if (push.type === 'overlaysChanged') {
    overlays = push.overlays
    renderCard()
  }
})

async function init(): Promise<void> {
  const { settings } = await send({ type: 'getSettings' })
  configured = !!settings.address && !!settings.apiKey
  if (!configured) return openSettings()
  const hello = await send({ type: 'hello' })
  view = hello.view
  go(view.book ? 'reader' : 'shelf')
  overlays = await send({ type: 'overlays' })
  receive(hello.view, '')
  void refreshActiveTab()
  void loadShelf()
  void followOthers()
  void refreshAutoSite()
}
void init()
