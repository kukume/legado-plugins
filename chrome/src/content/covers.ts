import { alphaOf, shadowHost } from './dom.ts'

/**
 * 浮层在最上层，会盖住网页自己的弹窗、固定的顶栏等。这里找出网页中挡在目标元素前面的东西，
 * 浮层在这些位置挖空，让它们照常显示和点击
 */

export interface Rect {
  left: number
  top: number
  right: number
  bottom: number
}

const parentOf = (e: Element): Element | null => e.parentElement ?? shadowHost(e)

function within(el: Element, ancestor: Element): boolean {
  for (let e: Element | null = el; e; e = parentOf(e)) if (e === ancestor) return true
  return false
}

/** 看得见的东西：铺满页面、只用来接收点击的透明层不算 */
function isPainted(el: Element): boolean {
  if (!el.checkVisibility({ opacityProperty: true })) return false
  if (el.matches('img, video, canvas, iframe, svg, input, textarea, select, button')) return true
  const cs = getComputedStyle(el)
  if (cs.backgroundImage !== 'none' || alphaOf(cs.backgroundColor) > 0) return true
  return [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && !!n.nodeValue?.trim())
}

/** 浮在页面上、不跟着内容滚动的 */
function isFloating(el: Element, target: Element): boolean {
  for (let e: Element | null = el; e && !within(target, e); e = parentOf(e)) {
    if (/^(fixed|sticky)$/.test(getComputedStyle(e).position)) return true
  }
  return false
}

const MAX_POINTS = 150
const STEP = 40

/**
 * 在 area 里取一些点，看目标元素前面有什么。
 * 返回 'all' 表示被整个挡住（网页打开了模态对话框）。
 * onlyFloating：输入框里的图标、网页自己画的占位文字也在输入框前面，不能算
 */
export function findCovers(target: Element, ignore: Element, area: Rect, onlyFloating: boolean): Element[] | 'all' {
  const left = Math.max(area.left, 0) + 1
  const top = Math.max(area.top, 0) + 1
  const right = Math.min(area.right, innerWidth) - 1
  const bottom = Math.min(area.bottom, innerHeight) - 1
  if (right < left || bottom < top) return []
  const root = target.getRootNode() as Document | ShadowRoot
  const step = Math.max(STEP, Math.sqrt(((right - left) * (bottom - top)) / MAX_POINTS))
  const cols = Math.ceil((right - left) / step)
  const rows = Math.ceil((bottom - top) / step)
  const seen = new Map<Element, boolean>()
  for (let i = 0; i <= rows; i++) {
    for (let j = 0; j <= cols; j++) {
      const x = left + ((right - left) * j) / Math.max(1, cols)
      const y = top + ((bottom - top) * i) / Math.max(1, rows)
      for (const el of root.elementsFromPoint(x, y)) {
        if (el === ignore) continue
        if (within(el, target) || within(target, el)) break
        if (seen.has(el)) continue
        // 点在对话框外面的遮罩上时，得到的也是对话框
        if (el.matches(':modal')) {
          const r = el.getBoundingClientRect()
          if (x < r.left || x > r.right || y < r.top || y > r.bottom) return 'all'
        }
        seen.set(el, isPainted(el) && (!onlyFloating || isFloating(el, target)))
      }
    }
  }
  return [...seen].filter(([, covers]) => covers).map(([el]) => el)
}

/** area 去掉 holes 后剩下的部分，拆成互不重叠的矩形 */
export function subtract(area: Rect, holes: Rect[]): Rect[] {
  let rest = [area]
  for (const h of holes) {
    rest = rest.flatMap((r) => {
      const top = Math.max(r.top, h.top)
      const bottom = Math.min(r.bottom, h.bottom)
      const left = Math.max(r.left, h.left)
      const right = Math.min(r.right, h.right)
      if (left >= right || top >= bottom) return [r]
      return [
        { ...r, bottom: top },
        { ...r, top: bottom },
        { left: r.left, right: left, top, bottom },
        { left: right, right: r.right, top, bottom },
      ].filter((p) => p.right > p.left && p.bottom > p.top)
    })
  }
  return rest
}
