/**
 * 浮层的容器：关闭的 shadow DOM（网页脚本读不到里面的文字、网页样式影响不到它）。
 * 用 popover 放在最上层，网页弹窗里的输入框也能盖上；该让开的地方由 covers.ts 找出来
 */
export class Layer {
  readonly root: ShadowRoot
  private readonly host = document.createElement('div')

  constructor(css: string) {
    this.host.popover = 'manual'
    this.host.style.cssText =
      'all:initial!important;position:fixed!important;inset:0!important;width:auto!important;height:auto!important;' +
      'background:none!important;border:0!important;padding:0!important;margin:0!important;overflow:visible!important;pointer-events:none!important;'
    this.root = this.host.attachShadow({ mode: 'closed' })
    const sheet = new CSSStyleSheet()
    sheet.replaceSync(css)
    this.root.adoptedStyleSheets = [sheet]
  }

  show(): void {
    if (!this.host.isConnected) document.documentElement.append(this.host)
    // 重新打开一次，排到网页后来打开的弹窗上面
    if (this.host.matches(':popover-open')) this.host.hidePopover()
    this.host.showPopover()
  }

  remove(): void {
    this.host.remove()
  }

  get element(): HTMLElement {
    return this.host
  }
}
