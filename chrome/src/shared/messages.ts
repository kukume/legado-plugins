import type { Book, RemoteProgress, Settings, View } from './types.ts'

/** 网页里的内容脚本可以发给后台的消息 */
export type ContentRequest =
  | { type: 'hello' }
  | { type: 'move'; offset: number }
  | { type: 'chapter'; delta: 1 | -1 }
  | { type: 'retry' }
  | { type: 'shown'; on: boolean }
  | { type: 'saveTarget'; selector: string }
  | { type: 'overlay'; state: OverlayState | null }

/** 只有插件自己的页面（侧边栏）可以发的消息 */
export type PanelRequest =
  | { type: 'shelf' }
  | { type: 'chapters' }
  | { type: 'openBook'; id: number }
  | { type: 'openChapter'; index: number }
  | { type: 'remote'; progress: RemoteProgress }
  | { type: 'getSettings' }
  | { type: 'saveSettings'; settings: Partial<Settings> }
  | { type: 'tab'; tabId: number; action: TabAction }
  | { type: 'autoSite'; url: string; on: boolean }
  | { type: 'overlays' }

export type Request = ContentRequest | PanelRequest
/** locate：浮层开着但还没有位置时，让用户选一个 */
/** key:*：网页正在选取元素、焦点却在侧边栏时，侧边栏转发的按键 */
export type TabAction = 'key:Escape' | 'key:Enter' | 'key:ArrowUp' | 'key:ArrowDown' | 'locate' | 'toggle' | 'show' | 'pick' | 'next' | 'prev'

/** 标签页里浮层的状态（关闭时为 null） */
export interface OverlayState {
  /** 当前段/本章总段数；还没有显示位置时为空 */
  page: string
  /** 正在让用户点选位置 */
  picking: boolean
}

/** 各标签页的浮层：标签页 id → 状态 */
export type Overlays = Record<string, OverlayState>

export interface Hello {
  view: View
  /** 这个网站上次选取的元素 */
  selector: string
  /** 用户让这个网站自动显示，并且没有用快捷键隐藏 */
  autoShow: boolean
}

export interface PanelSettings {
  settings: Settings
  clientId: string
  /** 自动显示的网站 */
  autoSites: string[]
}

export interface ResponseMap {
  hello: Hello
  shelf: Book[]
  chapters: string[]
  getSettings: PanelSettings
  overlays: Overlays
}
export type ResponseOf<T extends Request['type']> = T extends keyof ResponseMap ? ResponseMap[T] : undefined

export type Reply = { ok: true; data: unknown } | { ok: false; error: string }

/** 后台推送的消息。origin 为引起变化的一方，它自己已经更新过，不用再处理 */
export type Push =
  | { type: 'view'; view: View; origin: string }
  | { type: 'action'; action: TabAction }
  | { type: 'overlaysChanged'; overlays: Overlays }

/**
 * 推送和请求的 type 不能重名：侧边栏发出的请求也会送到其他窗口的侧边栏，
 * 重名时会被当成推送处理。这里重名会编译失败
 */
const pushTypesAreDistinct: [Extract<Push['type'], Request['type']>] extends [never] ? true : false = true
void pushTypesAreDistinct

export async function send<R extends Request>(req: R): Promise<ResponseOf<R['type']>> {
  const reply: Reply = await chrome.runtime.sendMessage(req)
  if (!reply.ok) throw new Error(reply.error)
  return reply.data as ResponseOf<R['type']>
}
