/** 书架中的书（GET /openapi/v1/shelf） */
export interface Book {
  id: number
  name: string
  author: string
  latestChapterTitle: string
  /** 当前阅读章节在服务器目录中的序号（含卷名） */
  durChapterIndex: number
  /** 章内位置（比例 0~10000，与网页版相同） */
  durChapterPos: number
  durChapterTitle: string
  /** 上次保存进度的时间（毫秒，服务器时间） */
  durChapterTime: number
}

export interface Chapter {
  /** 服务器目录中的序号，与列表下标不一定相同（卷名已过滤） */
  index: number
  title: string
}

/** 浮层的两种模式：盖在空输入框上 / 盖在选取的网页元素上 */
export type Mode = 'input' | 'element'

export interface Settings {
  address: string
  apiKey: string
  mode: Mode
  /** 每页最多字数，0 表示铺满 */
  maxChars: number
  /** 字号 px，0 表示跟随网页 */
  fontSize: number
  /** 文字颜色，留空跟随网页 */
  color: string
  /** 在末尾显示 当前段/本章总段数 */
  showProgress: boolean
  /** 按住 Alt（Option）在网页任意位置滚动滚轮翻页 */
  wheelPaging: boolean
  /** 鼠标侧键（后退 / 前进）翻页 */
  sideButtons: boolean
}

/** 浮层用到的设置。内容脚本运行在网页进程里，不给它服务器地址和 API Key */
export type OverlaySettings = Omit<Settings, 'address' | 'apiKey'>

/** 阅读状态，由后台统一维护，推送给侧边栏和各标签页 */
export interface View {
  book: { id: number; name: string } | null
  chapterTitle: string
  /** 当前章在目录列表中的下标 */
  index: number
  total: number
  text: string
  /** 当前页开头在 text 中的位置；等于 text.length 表示要显示最后一页（往回翻到上一章时） */
  offset: number
  loading: boolean
  error: string
  settings: OverlaySettings
}

/** 其他端保存的进度（SSE 事件 progress） */
export interface RemoteProgress {
  bookId: number
  index: number
  pos: number
}
