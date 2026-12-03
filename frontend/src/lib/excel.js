/**
 * Đọc và ghi tệp Excel (.xlsx) ngay trong trình duyệt, không cần thư viện ngoài.
 * Tệp .xlsx là một tệp zip chứa các tệp XML.
 */
import { formatValue, isNull, timeContext } from './engine'
import { uniqueNames } from './parse'

const DAY = 86400000
const EPOCH = 25569 // số ngày từ 1900 (Excel) tới 1970
const MAX_ROWS = 1048576
const MAX_COLS = 16384
const MAX_TEXT = 32767

const startsWith = (buffer, bytes) => {
  const b = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, bytes.length))
  return bytes.every((x, i) => b[i] === x)
}
const isOldFormat = (buffer) => startsWith(buffer, [0xd0, 0xcf, 0x11, 0xe0])
export const isExcel = (buffer) => startsWith(buffer, [0x50, 0x4b, 0x03, 0x04]) || isOldFormat(buffer)
export const OLD_EXCEL = 'Chưa đọc được tệp Excel đời cũ (.xls). Hãy mở tệp bằng Excel và lưu lại thành .xlsx.'

// ---------- zip ----------
const pipe = (data, stream) => new Response(new Blob([data]).stream().pipeThrough(stream)).arrayBuffer()

function unzip(buffer) {
  const v = new DataView(buffer)
  const bad = () => new Error('Tệp Excel bị hỏng hoặc tải chưa đủ.')
  let e = buffer.byteLength - 22
  while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--
  if (e < 0) throw bad()
  const entries = new Map()
  let p = v.getUint32(e + 16, true)
  for (let i = v.getUint16(e + 10, true); i > 0; i--) {
    if (p + 46 > buffer.byteLength || v.getUint32(p, true) !== 0x02014b50) throw bad()
    const nameLen = v.getUint16(p + 28, true)
    const name = new TextDecoder().decode(new Uint8Array(buffer, p + 46, nameLen))
    entries.set(name.replace(/\\/g, '/').toLowerCase(), { method: v.getUint16(p + 10, true), size: v.getUint32(p + 20, true), at: v.getUint32(p + 42, true) })
    p += 46 + nameLen + v.getUint16(p + 30, true) + v.getUint16(p + 32, true)
  }
  return async (path) => {
    const f = entries.get(path.toLowerCase())
    if (!f) return null
    const start = f.at + 30 + v.getUint16(f.at + 26, true) + v.getUint16(f.at + 28, true)
    let data = new Uint8Array(buffer, start, f.size)
    if (f.method === 8) data = await pipe(data, new DecompressionStream('deflate-raw')).catch(() => { throw bad() })
    const xml = new TextDecoder().decode(data)
    // Một số phần mềm ghi thẻ có tiền tố, vd. <x:row>
    return /<\w+:(worksheet|workbook|sst|styleSheet|Relationships)\b/.test(xml.slice(0, 2000)) ? xml.replace(/<(\/?)\w+:/g, '<$1') : xml
  }
}

const CRC = new Uint32Array(256).map((_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n })
function crc32(parts) {
  let c = 0xffffffff
  for (const p of parts) for (let i = 0; i < p.length; i++) c = CRC[(c ^ p[i]) & 255] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/** files: [tên, các đoạn văn bản] */
async function zip(files) {
  const enc = new TextEncoder()
  const body = [], dir = []
  let at = 0, dirSize = 0
  for (const [path, texts] of files) {
    const parts = texts.map((t) => enc.encode(t))
    const data = new Uint8Array(await new Response(new Blob(parts).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer())
    const name = enc.encode(path)
    const common = new DataView(new ArrayBuffer(26))
    common.setUint16(0, 20, true)
    common.setUint16(2, 0x0800, true)
    common.setUint16(4, 8, true)
    common.setUint16(8, 0x21, true)
    common.setUint32(10, crc32(parts), true)
    common.setUint32(14, data.length, true)
    common.setUint32(18, parts.reduce((a, x) => a + x.length, 0), true)
    common.setUint16(22, name.length, true)
    body.push(new Uint8Array([0x50, 0x4b, 3, 4]), common.buffer, name, data)
    const tail = new DataView(new ArrayBuffer(14))
    tail.setUint32(10, at, true)
    dir.push(new Uint8Array([0x50, 0x4b, 1, 2, 20, 0]), common.buffer, tail.buffer, name)
    at += 30 + name.length + data.length
    dirSize += 46 + name.length
  }
  const end = new DataView(new ArrayBuffer(22))
  end.setUint32(0, 0x06054b50, true)
  end.setUint16(8, files.length, true)
  end.setUint16(10, files.length, true)
  end.setUint32(12, dirSize, true)
  end.setUint32(16, at, true)
  return new Blob([...body, ...dir, end.buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
}

// ---------- đọc ----------
const ENT = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' }
const unesc = (s) => (s.includes('&') ? s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (m, h, d, n) => (h ? String.fromCodePoint(parseInt(h, 16)) : d ? String.fromCodePoint(+d) : ENT[n] ?? m)) : s)
const text = (xml) => {
  let out = ''
  for (const m of xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)) out += m[1]
  return decodeText(out)
}
const decodeText = (s) => unesc(s).replace(/_x([0-9A-Fa-f]{4})_/g, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/\r\n?/g, '\n')
const attr = (s, name) => { const m = s.match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*"([^"]*)"`)); return m ? unesc(m[1]) : null }

/** Loại định dạng ô: 'date' | 'time' | số chữ số cần đệm 0 | null */
function formatKind(id, code) {
  if (code === undefined) {
    if ((id >= 14 && id <= 17) || id === 22 || (id >= 27 && id <= 31) || id === 36 || (id >= 50 && id <= 58)) return 'date'
    return (id >= 18 && id <= 21) || (id >= 32 && id <= 35) || (id >= 45 && id <= 47) ? 'time' : null
  }
  if (/^0{2,}$/.test(code)) return code.length // vd. 0000000000 cho số điện thoại
  const c = code.split(';')[0].replace(/"[^"]*"|\\.|_.|\*./g, '').replace(/\[(h+|m+|s+)\]/gi, '$1').replace(/\[[^\]]*\]|general/gi, '')
  return /[yd]|mmm/i.test(c) ? 'date' : /[hs]/i.test(c) ? 'time' : null
}

function readStyles(xml) {
  if (!xml) return []
  const custom = new Map([...xml.matchAll(/<numFmt\b([^>]*)>/g)].map((m) => [+attr(m[1], 'numFmtId'), attr(m[1], 'formatCode') || '']))
  const xfs = xml.match(/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/)?.[1] || ''
  return [...xfs.matchAll(/<xf\b([^>]*)>/g)].map((m) => { const id = +(attr(m[1], 'numFmtId') || 0); return formatKind(id, custom.get(id)) })
}

const pad = (n) => String(n).padStart(2, '0')
function readNumber(raw, kind, shift) {
  const n = Number(raw)
  if (raw === '' || Number.isNaN(n)) return null
  if (kind === 'date') return new Date(Math.round((n + shift + (n < 60 && !shift ? 1 : 0) - EPOCH) * 86400) * 1000)
  if (kind === 'time') { const s = Math.round(n * 86400); return `${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}` }
  if (typeof kind === 'number' && Number.isInteger(n) && n >= 0) return String(n).padStart(kind, '0')
  return Number(n.toPrecision(15)) // Excel chỉ giữ 15 chữ số
}

function readSheet(xml, shared, styles, shift) {
  const grid = []
  let r = -1
  for (const row of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const rn = row[1].match(/(?:^|\s)r="(\d+)"/)
    r = rn ? +rn[1] - 1 : r + 1
    if (!row[2]) continue
    const cells = []
    let c = -1
    for (const m of row[2].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = m[1].match(/(?:^|\s)r="([A-Z]+)/)
      if (ref) { c = 0; for (const ch of ref[1]) c = c * 26 + ch.charCodeAt(0) - 64; c-- } else c++
      if (!m[2]) continue
      const t = m[1].match(/(?:^|\s)t="(\w+)"/)?.[1] || 'n'
      const raw = m[2].match(/<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/)?.[1]
      let v = null
      if (t === 'inlineStr') v = text(m[2])
      else if (raw === undefined || t === 'e') v = null
      else if (t === 's') v = shared[+raw] ?? null
      else if (t === 'str') v = decodeText(raw)
      else if (t === 'b') v = raw.trim() === '1'
      else if (t === 'd') { const ms = Date.parse(/Z$|T.*[+-]\d\d:/.test(raw) || !raw.includes('T') ? raw : `${raw}Z`); v = Number.isNaN(ms) ? raw : new Date(ms) } else v = readNumber(raw, styles[+(m[1].match(/(?:^|\s)s="(\d+)"/)?.[1] || 0)], shift)
      if (v !== null && v !== '') cells[c] = v
    }
    if (cells.length) grid[r] = cells
  }
  return Array.from(grid, (x) => x || [])
}

const isoDate = (d) => { const s = d.toISOString(); return s.endsWith('T00:00:00.000Z') ? s.slice(0, 10) : s.slice(0, 19).replace('T', ' ') }
function typeColumn(raw) {
  const v = raw.filter((x) => x !== null)
  if (v.length) {
    if (v.every((x) => typeof x === 'number')) return { type: v.every(Number.isSafeInteger) ? 'int' : 'float', values: raw }
    if (v.every((x) => typeof x === 'boolean')) return { type: 'bool', values: raw }
    if (v.every((x) => x instanceof Date)) return { type: v.every((x) => x.getTime() % DAY === 0) ? 'date' : 'datetime', values: raw.map((x) => (x ? x.getTime() : null)) }
  }
  return { type: 'string', values: raw.map((x) => (x instanceof Date ? isoDate(x) : typeof x === 'boolean' ? (x ? 'True' : 'False') : x)) }
}

/** Bảng thường có dòng tên báo cáo phía trên: dòng tiêu đề là dòng đầu tiên có ít nhất nửa số cột. */
function toTable(grid, header) {
  const count = (r) => r.reduce((a) => a + 1, 0)
  const used = new Set()
  let most = 0
  for (const r of grid) { r.forEach((_, i) => used.add(i)); most = Math.max(most, count(r)) }
  if (!most) return { columns: [], rows: [] }
  let first = grid.findIndex((r) => count(r) > 0)
  if (header) {
    const h = grid.slice(0, first + 20).findIndex((r) => count(r) >= most / 2)
    if (h > first) first = h
  }
  const head = header ? grid[first] : []
  const body = grid.slice(first + (header ? 1 : 0))
  const idx = [...used].sort((a, b) => a - b).filter((i) => head[i] !== undefined || body.some((r) => r[i] !== undefined))
  const names = uniqueNames(idx.map((i) => (head[i] instanceof Date ? isoDate(head[i]) : String(head[i] ?? '').replace(/\s+/g, ' '))))
  const cols = idx.map((i) => typeColumn(body.map((r) => r[i] ?? null)))
  return {
    columns: names.map((name, j) => ({ name, type: cols[j].type })),
    rows: body.map((_, i) => Object.fromEntries(names.map((n, j) => [n, cols[j].values[i]]))),
  }
}

/** Đọc một trang tính; không chọn thì lấy trang đầu tiên có dữ liệu. */
export async function parseExcel(buffer, opts = {}) {
  if (isOldFormat(buffer)) {
    // Tệp .xlsx đặt mật khẩu cũng dùng vỏ của định dạng cũ
    const locked = new TextDecoder('utf-16le').decode(buffer.slice(0, buffer.byteLength & ~1)).includes('EncryptedPackage')
    throw new Error(locked ? 'Tệp Excel đang đặt mật khẩu. Hãy bỏ mật khẩu rồi nhập lại.' : OLD_EXCEL)
  }
  const read = unzip(buffer)
  const rootRels = await read('_rels/.rels')
  const main = [...(rootRels || '').matchAll(/<Relationship\b([^>]*)>/g)].find((m) => /\/officeDocument$/.test(attr(m[1], 'Type') || ''))
  const bookPath = (main ? attr(main[1], 'Target') : 'xl/workbook.xml').replace(/^\//, '')
  const book = await read(bookPath)
  if (!book || !/<sheets\b/.test(book)) throw new Error('Đây không phải tệp Excel .xlsx.')
  const dir = bookPath.slice(0, bookPath.lastIndexOf('/') + 1)
  const rels = new Map()
  for (const m of ((await read(`${dir}_rels/${bookPath.slice(dir.length)}.rels`)) || '').matchAll(/<Relationship\b([^>]*)>/g)) {
    const target = attr(m[1], 'Target') || ''
    rels.set(attr(m[1], 'Id'), { type: attr(m[1], 'Type') || '', path: target.startsWith('/') ? target.slice(1) : dir + target.replace(/^\.\//, '') })
  }
  const part = (kind) => [...rels.values()].find((x) => x.type.endsWith(`/${kind}`))?.path
  const sst = part('sharedStrings') && await read(part('sharedStrings'))
  const shared = [...(sst || '').matchAll(/<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g)].map((m) => text(m[1] || ''))
  const styles = readStyles(part('styles') && await read(part('styles')))
  const shift = /<workbookPr\b[^>]*date1904="(1|true)"/.test(book) ? 1462 : 0
  const sheets = [...book.matchAll(/<sheet\b([^>]*)>/g)]
    .map((m) => ({ name: attr(m[1], 'name'), hidden: /hidden/i.test(attr(m[1], 'state') || ''), rel: rels.get(attr(m[1], '\\w+:id')) }))
    .filter((s) => s.rel?.type.endsWith('/worksheet'))
  if (!sheets.length) throw new Error('Tệp Excel không có trang tính nào.')
  const load = async (s) => toTable(readSheet((await read(s.rel.path)) || '', shared, styles, shift), opts.header !== false)
  let sheet = sheets.find((s) => s.name === opts.sheet)
  let table = sheet && await load(sheet)
  if (!sheet) {
    for (const s of [...sheets.filter((x) => !x.hidden), ...sheets.filter((x) => x.hidden)]) {
      const t = await load(s)
      if (!sheet || t.columns.length) { sheet = s; table = t }
      if (t.columns.length) break
    }
  }
  return { table, format: 'excel', sheet: sheet.name, sheets: sheets.map((s) => s.name) }
}

// ---------- ghi ----------
const esc = (s) => s
  .replace(/_x(?=[0-9A-Fa-f]{4}_)/g, '_x005F_x')
  // eslint-disable-next-line no-control-regex
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const colName = (i) => { let s = ''; for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s }
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const PKG = 'http://schemas.openxmlformats.org/package/2006'
const MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml'
// kiểu ô: 0 thường, 1 tiêu đề, 2 ngày, 3 ngày giờ, 4 số nguyên
const STYLES = `${HEAD}<styleSheet xmlns="${NS}"><numFmts count="2"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd"/><numFmt numFmtId="165" formatCode="yyyy\\-mm\\-dd\\ hh:mm:ss"/></numFmts>`
  + '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>'
  + '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>'
  + '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
  + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="5">'
  + '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>'
  + [164, 165, 1].map((n) => `<xf numFmtId="${n}" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>`).join('')
  + '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'

/** Ghi bảng thành tệp .xlsx: số, ngày, đúng/sai giữ đúng kiểu; văn bản (vd. số điện thoại) giữ số 0 ở đầu. */
export async function toXlsx(table) {
  const { columns, rows } = table
  if (rows.length + 1 > MAX_ROWS || columns.length > MAX_COLS) throw new Error('Dữ liệu vượt giới hạn của Excel (1.048.576 dòng, 16.384 cột). Hãy chọn định dạng CSV.')
  const ctx = timeContext(table)
  const refs = columns.map((_, i) => colName(i))
  const str = (ref, s, style) => {
    if (s.length > MAX_TEXT) throw new Error(`Ô ${ref} dài hơn 32.767 ký tự, Excel không chứa được. Hãy chọn định dạng CSV.`)
    return `<c r="${ref}"${style ? ` s="${style}"` : ''} t="inlineStr"><is><t xml:space="preserve">${esc(s)}</t></is></c>`
  }
  const cell = (v, c, ref) => {
    if (isNull(v)) return ''
    if (c.type === 'bool' && typeof v === 'boolean') return `<c r="${ref}" t="b"><v>${v ? 1 : 0}</v></c>`
    if (typeof v === 'number' && Number.isFinite(v)) {
      if (c.type === 'int') return `<c r="${ref}" s="4"><v>${v}</v></c>`
      if (c.type === 'float') return `<c r="${ref}"><v>${v}</v></c>`
      const serial = v / DAY + EPOCH
      if ((c.type === 'date' || c.type === 'datetime') && serial >= 61) return `<c r="${ref}" s="${c.type === 'datetime' && ctx[c.name]?.withTime ? 3 : 2}"><v>${serial}</v></c>`
    }
    return str(ref, formatValue(v, c.type, ctx[c.name]))
  }
  const widths = columns.map((c) => rows.slice(0, 200).reduce((m, r) => Math.max(m, formatValue(r[c.name], c.type, ctx[c.name]).length), c.name.length + 3))
  const last = refs.length ? `${refs[refs.length - 1]}${rows.length + 1}` : 'A1'
  const parts = [`${HEAD}<worksheet xmlns="${NS}"><dimension ref="A1:${last}"/><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
    + (refs.length ? `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${Math.min(Math.max(w + 2, 9), 60)}" customWidth="1"/>`).join('')}</cols>` : '')
    + `<sheetData><row r="1">${columns.map((c, i) => str(`${refs[i]}1`, c.name, 1)).join('')}</row>`]
  for (let i = 0; i < rows.length; i += 2000) {
    parts.push(rows.slice(i, i + 2000).map((r, k) => {
      const n = i + k + 2
      return `<row r="${n}">${columns.map((c, j) => cell(r[c.name], c, refs[j] + n)).join('')}</row>`
    }).join(''))
  }
  parts.push(`</sheetData>${refs.length ? `<autoFilter ref="A1:${last}"/>` : ''}</worksheet>`)
  return zip([
    ['[Content_Types].xml', [`${HEAD}<Types xmlns="${PKG}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${MIME}.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${MIME}.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="${MIME}.styles+xml"/></Types>`]],
    ['_rels/.rels', [`${HEAD}<Relationships xmlns="${PKG}/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`]],
    ['xl/workbook.xml', [`${HEAD}<workbook xmlns="${NS}" xmlns:r="${REL}"><sheets><sheet name="Dữ liệu sạch" sheetId="1" r:id="rId1"/></sheets></workbook>`]],
    ['xl/_rels/workbook.xml.rels', [`${HEAD}<Relationships xmlns="${PKG}/relationships"><Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${REL}/styles" Target="styles.xml"/></Relationships>`]],
    ['xl/styles.xml', [STYLES]],
    ['xl/worksheets/sheet1.xml', parts],
  ])
}
