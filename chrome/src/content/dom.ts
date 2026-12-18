/** 可以盖文字的输入框类型（不含密码、数字、日期等） */
const TEXT_TYPES = new Set(['text', 'search', 'email', 'url', 'tel'])

/** 当前聚焦的元素（进入开放的 shadow DOM） */
export function focusedElement(): Element | null {
  let el = document.activeElement
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement
  return el
}

/** 元素所在的文字输入框；富文本编辑器取可编辑区域的根元素 */
export function textField(el: Element | null): HTMLElement | null {
  if (el instanceof HTMLTextAreaElement) return el.readOnly || el.disabled ? null : el
  if (el instanceof HTMLInputElement) return TEXT_TYPES.has(el.type) && !el.readOnly && !el.disabled ? el : null
  if (!(el instanceof HTMLElement) || !el.isContentEditable) return null
  let root = el
  while (root.parentElement?.isContentEditable) root = root.parentElement
  // designMode 的整页编辑器不算输入框
  return root === document.body || root === document.documentElement ? null : root
}

export function isEmptyField(el: HTMLElement): boolean {
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return !el.value
  // 空的富文本里常有零宽字符占位
  return !el.textContent?.replace(/[\s​﻿]/g, '') && !el.querySelector('img, video, table, hr, li')
}

/** 能唯一定位元素的 CSS 选择器：从最近的带 id 的祖先开始，逐级写标签和序号 */
export function selectorOf(el: Element): string {
  const parts: string[] = []
  for (let e: Element | null = el; e && e !== document.documentElement; e = e.parentElement) {
    // 带数字的 id 多半是自动生成的，下次打开就变了
    if (e.id && !/\d/.test(e.id)) {
      const s = `#${CSS.escape(e.id)}`
      if (document.querySelectorAll(s).length === 1) {
        parts.unshift(s)
        break
      }
    }
    const tag = CSS.escape(e.localName)
    const same = e.parentElement ? [...e.parentElement.children].filter((c) => c.localName === e.localName) : [e]
    parts.unshift(same.length > 1 ? `${tag}:nth-of-type(${same.indexOf(e) + 1})` : tag)
  }
  return parts.join(' > ')
}

/** 元素里第一段正文所在的元素：它的字体才是读者看到的，外层容器的字体往往不同 */
export function textSource(el: Element): Element {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  let fallback: Element | null = null
  for (let n = walker.nextNode(), i = 0; n && i < 2000; n = walker.nextNode(), i++) {
    const parent = n.parentElement
    const length = (n.nodeValue ?? '').trim().length
    if (!parent || !length || /^(script|style|noscript)$/.test(parent.localName) || !parent.getClientRects().length) continue
    if (length >= 12) return parent
    fallback ??= parent
  }
  return fallback ?? el
}

/** 元素背后的颜色：从里到外叠加半透明的背景，直到遇到不透明的 */
export function backgroundOf(el: Element): { color: string; layers: string[] } {
  const layers: string[] = []
  for (let e: Element | null = el; e; e = e.parentElement ?? shadowHost(e)) {
    const color = getComputedStyle(e).backgroundColor
    const alpha = alphaOf(color)
    if (alpha === 0) continue
    if (alpha === 1) return { color, layers }
    layers.push(color)
  }
  return { color: 'Canvas', layers }
}

export const shadowHost = (e: Element) => {
  const root = e.getRootNode()
  return root instanceof ShadowRoot ? root.host : null
}

/** 计算后的颜色的不透明度：rgba(0, 0, 0, 0.5)、color(srgb 1 1 1 / 0.5) */
export function alphaOf(color: string): number {
  if (color === 'transparent') return 0
  const m = /^rgba\(.*,\s*([\d.]+)\)$/.exec(color) ?? /\/\s*([\d.]+)\)$/.exec(color)
  return m ? Number(m[1]) : 1
}

/** 会裁剪内容的祖先（滚动区域等） */
export function clippingAncestors(el: Element): Element[] {
  const out: Element[] = []
  for (let e = el.parentElement ?? shadowHost(el); e && e !== document.body && e !== document.documentElement; e = e.parentElement ?? shadowHost(e)) {
    if (getComputedStyle(e).overflow !== 'visible') out.push(e)
  }
  return out
}
