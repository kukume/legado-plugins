import { Layer } from './layer.ts'

let cancelCurrent: (() => void) | undefined
let keyCurrent: ((key: string) => boolean) | undefined

/** 让用户在网页上点选一个元素；取消（Esc、右键）时返回 null */
export function pickElement(): Promise<Element | null> {
  cancelCurrent?.()
  return new Promise((resolve) => {
    const layer = new Layer(`
      .shield { position: fixed; inset: 0; pointer-events: auto; cursor: crosshair; }
      .box { position: fixed; box-sizing: border-box; border: 2px solid #1a73e8; background: rgba(26, 115, 232, .12); border-radius: 2px; }
      .tip { position: fixed; left: 50%; top: 16px; transform: translateX(-50%); padding: 8px 14px; border-radius: 8px;
        background: rgba(32, 33, 36, .92); color: #fff; font: 13px/1.5 system-ui, sans-serif; white-space: nowrap; }
    `)
    // 透明罩子接住所有鼠标事件：点选时不会触发网页上的链接和按钮
    const shield = document.createElement('div')
    shield.className = 'shield'
    const box = document.createElement('div')
    box.className = 'box'
    box.hidden = true
    const tip = document.createElement('div')
    tip.className = 'tip'
    tip.textContent = '点选要显示文字的位置，↑ ↓ 扩大或缩小范围，Esc 或右键取消'
    layer.root.append(shield, box, tip)

    let hovered: Element | null = null
    /** 按 ↑ 扩大范围时经过的元素，按 ↓ 原路返回 */
    let path: Element[] = []

    const select = (el: Element | null) => {
      hovered = el
      box.hidden = !el
      if (!el) return
      const r = el.getBoundingClientRect()
      Object.assign(box.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` })
    }
    const under = (e: MouseEvent) =>
      document.elementsFromPoint(e.clientX, e.clientY).find((x) => x !== layer.element && x !== document.documentElement && x !== document.body) ?? null

    const done = (el: Element | null) => {
      cancelCurrent = undefined
      keyCurrent = undefined
      window.removeEventListener('keydown', onKey, true)
      layer.remove()
      resolve(el)
    }
    /** 处理了这个按键时返回 true */
    const press = (key: string): boolean => {
      if (key === 'Escape') done(null)
      else if (key === 'Enter' && hovered) done(hovered)
      else if (key === 'ArrowUp') {
        if (hovered?.parentElement && hovered.parentElement !== document.body) {
          path.push(hovered)
          select(hovered.parentElement)
        }
      } else if (key === 'ArrowDown') {
        if (path.length) select(path.pop()!)
      } else return false
      return true
    }
    const onKey = (e: KeyboardEvent) => {
      if (!press(e.key)) return
      e.preventDefault()
      e.stopImmediatePropagation()
    }
    shield.addEventListener('mousemove', (e) => {
      path = []
      select(under(e))
    })
    shield.addEventListener('click', (e) => {
      e.stopPropagation()
      const el = hovered ?? under(e)
      if (el) done(el)
    })
    shield.addEventListener('contextmenu', (e) => {
      e.preventDefault()
      done(null)
    })
    window.addEventListener('keydown', onKey, true)
    cancelCurrent = () => done(null)
    keyCurrent = press
    layer.show()
  })
}

export const cancelPick = () => cancelCurrent?.()

/** 焦点在侧边栏时，由侧边栏转发过来的按键 */
export const pickerKey = (key: string) => void keyCurrent?.(key)
