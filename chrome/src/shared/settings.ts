import type { OverlaySettings, Settings } from './types.ts'

export const DEFAULT_SETTINGS: Settings = {
  address: '',
  apiKey: '',
  mode: 'input',
  maxChars: 0,
  fontSize: 0,
  color: '',
  showProgress: true,
  wheelPaging: true,
  sideButtons: true,
}

/** 补上协议、去掉末尾的斜杠；不是有效的 http(s) 地址时返回空 */
export function normalizeAddress(raw: string): string {
  const s = raw.trim().replace(/\/+$/, '')
  if (!s) return ''
  try {
    const u = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(s) ? s : `http://${s}`)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return ''
    return u.origin + u.pathname.replace(/\/+$/, '')
  } catch {
    return ''
  }
}

/** 网址对应的权限范围（不含端口，匹配该主机的所有端口） */
export function originPattern(url: string): string {
  const u = new URL(url)
  return `${u.protocol}//${u.hostname}/*`
}

export function overlaySettings({ mode, maxChars, fontSize, color, showProgress, wheelPaging, sideButtons }: Settings): OverlaySettings {
  return { mode, maxChars, fontSize, color, showProgress, wheelPaging, sideButtons }
}
