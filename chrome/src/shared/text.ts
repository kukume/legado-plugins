/** 正文里常见的命名实体（后台脚本里没有 DOM，不能用浏览器来解析） */
const ENTITIES: Record<string, string> = {
  nbsp: ' ', ensp: ' ', emsp: ' ', thinsp: ' ', lt: '<', gt: '>', amp: '&', quot: '"', apos: "'",
  ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', sbquo: '‚', bdquo: '„', laquo: '«', raquo: '»', lsaquo: '‹', rsaquo: '›',
  hellip: '…', mdash: '—', ndash: '–', middot: '·', bull: '•', sect: '§', para: '¶', deg: '°', times: '×', divide: '÷', plusmn: '±',
  copy: '©', reg: '®', trade: '™', yen: '¥', pound: '£', euro: '€', cent: '¢', frac12: '½', frac14: '¼', frac34: '¾',
  larr: '←', uarr: '↑', rarr: '→', darr: '↓', iexcl: '¡', iquest: '¿', shy: '', zwnj: '', zwj: '', zwsp: '',
}

function fromCode(code: number): string | undefined {
  // 与浏览器一样，128~159 按 windows-1252 解释（&#151; 是破折号）
  if (code >= 128 && code < 160) return new TextDecoder('windows-1252').decode(new Uint8Array([code]))
  if (!code || code > 0x10ffff || (code >= 0xd800 && code < 0xe000)) return undefined
  return String.fromCodePoint(code)
}

/** 认不出的原样保留 */
function decodeEntities(s: string): string {
  return s.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z][a-z\d]*));/gi, (raw, dec?: string, hex?: string, name?: string) => {
    if (name) return Object.hasOwn(ENTITIES, name) ? ENTITIES[name] : raw
    return fromCode(dec ? Number(dec) : parseInt(hex!, 16)) ?? raw
  })
}

/** 正文（可能带 HTML）→ 纯文本，段落以换行分隔 */
export function toPlainText(content: string): string {
  const s = content.includes('<')
    ? content
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/(p|div)\s*>/gi, '\n')
        .replace(/<[^>]+>/g, '')
    : content
  return decodeEntities(s)
    .replace(/\r\n?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
