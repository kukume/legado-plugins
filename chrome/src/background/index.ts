import { getShelf, type ApiConfig } from '../shared/api.ts'
import type { Hello, Overlays, OverlayState, PanelSettings, Push, Reply, Request, TabAction } from '../shared/messages.ts'
import { DEFAULT_SETTINGS, normalizeAddress, originPattern, overlaySettings } from '../shared/settings.ts'
import type { Settings, View } from '../shared/types.ts'
import { Reader } from './reader.ts'

// 内容脚本运行在网页进程里，不让它读到 API Key
void chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })

async function getSettings(): Promise<Settings> {
  const { settings } = await chrome.storage.local.get<{ settings?: Partial<Settings> }>('settings')
  return { ...DEFAULT_SETTINGS, ...settings }
}

let clientIdPromise: Promise<string> | undefined
function getClientId(): Promise<string> {
  return (clientIdPromise ??= (async () => {
    const saved = await chrome.storage.local.get<{ clientId?: string }>('clientId')
    if (saved.clientId) return saved.clientId
    const clientId = `chrome-${crypto.randomUUID()}`
    await chrome.storage.local.set({ clientId })
    return clientId
  })())
}

async function apiConfig(): Promise<ApiConfig> {
  const { address, apiKey } = await getSettings()
  return { address, apiKey, clientId: await getClientId() }
}

/**
 * 去掉发往阅读 Web 的请求的 Origin 头：服务端设置了允许跨域的网站（LEGADO_CORS）时，
 * 会拒绝带有其他 Origin 的请求，保存进度就会失败。只影响插件自己发出的请求
 */
async function allowServer(address: string): Promise<void> {
  const id = 1
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: [id],
    addRules: address
      ? [
          {
            id,
            action: { type: 'modifyHeaders', requestHeaders: [{ header: 'origin', operation: 'remove' }] },
            condition: {
              initiatorDomains: [chrome.runtime.id],
              requestDomains: [new URL(address).hostname],
              resourceTypes: ['xmlhttprequest'],
            },
          },
        ]
      : [],
  })
}

const reader = new Reader(apiConfig, (origin) => void broadcast(origin))

async function view(): Promise<View> {
  const s = reader.state
  return {
    book: s.book && { id: s.book.id, name: s.book.name },
    chapterTitle: s.chapters[s.index]?.title ?? '',
    index: s.index,
    total: s.chapters.length,
    text: s.text,
    offset: s.offset,
    loading: s.loading,
    error: s.error,
    settings: overlaySettings(await getSettings()),
  }
}

/** 推送阅读状态给侧边栏和所有标签页（没有注入过内容脚本的标签页会报错，忽略） */
async function broadcast(origin = ''): Promise<void> {
  const push: Push = { type: 'view', view: await view(), origin }
  chrome.runtime.sendMessage(push).catch(() => {})
  for (const tab of await chrome.tabs.query({})) {
    if (tab.id !== undefined && String(tab.id) !== origin) chrome.tabs.sendMessage(tab.id, push).catch(() => {})
  }
}

// ---------- 标签页 ----------

/** 让标签页执行操作；还没有内容脚本时先注入（需要用户在这个标签页用过快捷键或点过图标，或授权了这个网站） */
async function tabAction(tabId: number, action: TabAction): Promise<void> {
  const push: Push = { type: 'action', action }
  try {
    await chrome.tabs.sendMessage(tabId, push)
    return
  } catch {
    // 还没有注入
  }
  if (action === 'next' || action === 'prev' || action === 'locate' || action.startsWith('key:')) return
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] })
  } catch {
    throw new Error('没有这个网页的权限：先切到这个网页按一次快捷键或点插件图标。浏览器自带页面和应用商店不支持')
  }
  await chrome.tabs.sendMessage(tabId, push)
}

async function autoSites(): Promise<string[]> {
  const scripts = await chrome.scripting.getRegisteredContentScripts()
  return scripts.flatMap((s) => s.matches ?? [])
}

async function setAutoSite(url: string, on: boolean): Promise<void> {
  const pattern = originPattern(url)
  const id = `auto:${pattern}`
  const registered = (await chrome.scripting.getRegisteredContentScripts({ ids: [id] })).length > 0
  if (on && !registered) {
    await chrome.scripting.registerContentScripts([{ id, matches: [pattern], js: ['content.js'], runAt: 'document_idle' }])
  } else if (!on && registered) {
    await chrome.scripting.unregisterContentScripts({ ids: [id] })
    const { address } = await getSettings()
    if (!address || originPattern(address) !== pattern) await chrome.permissions.remove({ origins: [pattern] })
  }
}

// 用户在 Chrome 的扩展设置里收回了网站权限：不再自动显示
chrome.permissions.onRemoved.addListener(async ({ origins = [] }) => {
  const ids = origins.map((o) => `auto:${o}`)
  const scripts = await chrome.scripting.getRegisteredContentScripts({ ids })
  if (scripts.length) await chrome.scripting.unregisterContentScripts({ ids: scripts.map((s) => s.id) })
})

chrome.action.onClicked.addListener((tab) => {
  // 不能先 await：打开侧边栏必须在用户点击的同一个调用里
  void chrome.sidePanel.open({ windowId: tab.windowId })
})

chrome.commands.onCommand.addListener(async (command, tab) => {
  if (tab?.id === undefined) return
  try {
    if (command === 'switch-mode') {
      const { mode } = await getSettings()
      await saveSettings({ mode: mode === 'input' ? 'element' : 'input' })
      await tabAction(tab.id, 'show')
    } else {
      await tabAction(tab.id, command as TabAction)
    }
  } catch {
    // 这个页面不允许插件运行：在图标上提示一下
    await chrome.action.setBadgeText({ tabId: tab.id, text: '×' })
  }
})

// ---------- 各标签页的浮层 ----------

/** 存在 storage.session：后台脚本重启后侧边栏还能知道哪些标签页开着浮层 */
async function overlays(): Promise<Overlays> {
  return (await chrome.storage.session.get<{ overlays?: Overlays }>('overlays')).overlays ?? {}
}

/** 串行修改，避免同时到达的消息互相覆盖 */
let overlayQueue = Promise.resolve()
function setOverlay(tabId: number, state: OverlayState | null): Promise<void> {
  overlayQueue = overlayQueue.then(async () => {
    const all = await overlays()
    const key = String(tabId)
    if (JSON.stringify(all[key] ?? null) === JSON.stringify(state)) return
    if (state) all[key] = state
    else delete all[key]
    await chrome.storage.session.set({ overlays: all })
    const push: Push = { type: 'overlaysChanged', overlays: all }
    chrome.runtime.sendMessage(push).catch(() => {})
  })
  return overlayQueue
}

chrome.tabs.onRemoved.addListener((tabId) => void setOverlay(tabId, null))
// 打开了新网页：原来的浮层没了（单页应用切换地址不算）
chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (change.status === 'loading') void setOverlay(tabId, null)
})

// ---------- 消息 ----------

async function saveSettings(patch: Partial<Settings>): Promise<void> {
  const old = await getSettings()
  const next = { ...old, ...patch }
  if (patch.address !== undefined) next.address = normalizeAddress(patch.address)
  if (patch.apiKey !== undefined) next.apiKey = patch.apiKey.trim()
  await chrome.storage.local.set({ settings: next })
  if (next.address !== old.address) await allowServer(next.address)
  if (next.address !== old.address || next.apiKey !== old.apiKey) reader.reset()
  else await broadcast()
}

/** 各网站上次选取的元素：主机名 → CSS 选择器 */
async function targets(): Promise<Record<string, string>> {
  return (await chrome.storage.local.get<{ targets?: Record<string, string> }>('targets')).targets ?? {}
}

const CONTENT_TYPES = new Set<Request['type']>(['hello', 'move', 'chapter', 'retry', 'shown', 'saveTarget', 'overlay'])

async function handle(req: Request, sender: chrome.runtime.MessageSender): Promise<unknown> {
  await reader.ready
  const fromPage = !sender.url?.startsWith(chrome.runtime.getURL(''))
  if (fromPage && !CONTENT_TYPES.has(req.type)) throw new Error('不允许的操作')
  const origin = fromPage ? String(sender.tab?.id) : 'panel'
  switch (req.type) {
    case 'hello': {
      reader.wake()
      let selector = ''
      let autoShow = false
      if (fromPage && sender.url?.startsWith('http')) {
        const { hidden } = await chrome.storage.session.get<{ hidden?: boolean }>('hidden')
        selector = (await targets())[new URL(sender.url).hostname] ?? ''
        autoShow = !hidden && (await autoSites()).includes(originPattern(sender.url))
      }
      return { view: await view(), selector, autoShow } satisfies Hello
    }
    case 'move':
      return reader.move(req.offset, origin)
    case 'chapter':
      return void reader.step(req.delta)
    case 'retry':
      return void reader.retry()
    case 'shown':
      return chrome.storage.session.set({ hidden: !req.on })
    case 'saveTarget':
      return chrome.storage.local.set({ targets: { ...(await targets()), [new URL(sender.url!).hostname]: req.selector } })

    case 'overlay':
      // 只接受顶层页面的（插件只在顶层页面显示浮层）
      if (sender.tab?.id === undefined || sender.frameId) return
      return setOverlay(sender.tab.id, req.state)

    case 'shelf':
      return getShelf(await apiConfig())
    case 'chapters':
      return reader.state.chapters.map((c) => c.title)
    case 'openBook':
      return void reader.open(req.id)
    case 'openChapter':
      return void reader.goto(req.index)
    case 'remote':
      return void reader.follow(req.progress)
    case 'getSettings':
      return {
        settings: await getSettings(),
        clientId: await getClientId(),
        autoSites: await autoSites(),
      } satisfies PanelSettings
    case 'saveSettings':
      return saveSettings(req.settings)
    case 'tab':
      return tabAction(req.tabId, req.action)
    case 'autoSite':
      return setAutoSite(req.url, req.on)
    case 'overlays':
      return overlays()
  }
}

chrome.runtime.onMessage.addListener((req: Request, sender, respond: (r: Reply) => void) => {
  handle(req, sender).then(
    (data) => respond({ ok: true, data }),
    (e: unknown) => respond({ ok: false, error: e instanceof Error ? e.message : String(e) }),
  )
  return true
})
