import { Layer } from './layer.ts'

let current: Layer | undefined
let timer: ReturnType<typeof setTimeout> | undefined

/** 页面底部的简短提示 */
export function toast(text: string): void {
  hideToast()
  current = new Layer(`
    div { position: fixed; left: 50%; bottom: 32px; transform: translateX(-50%); max-width: 80vw;
      padding: 8px 14px; border-radius: 8px; background: rgba(32, 33, 36, .92); color: #fff;
      font: 13px/1.5 system-ui, sans-serif; }
  `)
  const div = document.createElement('div')
  div.textContent = text
  current.root.append(div)
  current.show()
  timer = setTimeout(hideToast, 2600)
}

export function hideToast(): void {
  clearTimeout(timer)
  current?.remove()
  current = undefined
}
