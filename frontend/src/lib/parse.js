/** Đọc tệp CSV / JSON / JSON Lines thành bảng { columns: [{name, type}], rows: [{...}] }. */

export const ENCODINGS = [
  ['auto', 'Tự nhận'],
  ['utf-8', 'UTF-8'],
  ['windows-1258', 'Windows-1258'],
  ['windows-1252', 'Windows-1252'],
]
export const SEPARATORS = [
  ['auto', 'Tự nhận'],
  [',', 'Dấu phẩy ( , )'],
  [';', 'Dấu chấm phẩy ( ; )'],
  ['\t', 'Tab'],
  ['|', 'Gạch đứng ( | )'],
]
export const FORMATS = [
  ['auto', 'Tự nhận'],
  ['csv', 'CSV'],
  ['json', 'JSON'],
  ['jsonl', 'JSON Lines'],
]

export function decode(buffer, encoding = 'auto') {
  let text
  if (encoding && encoding !== 'auto') text = new TextDecoder(encoding).decode(buffer)
  else {
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(buffer) } catch { text = new TextDecoder('windows-1258').decode(buffer) }
  }
  return text.replace(/^﻿/, '')
}

export function detectFormat(name, text) {
  const ext = (String(name).match(/\.([^.]+)$/)?.[1] || '').toLowerCase()
  if (ext === 'jsonl' || ext === 'ndjson') return 'jsonl'
  const head = text.trimStart()
  if (ext === 'json' || head.startsWith('[') || head.startsWith('{')) {
    try { JSON.parse(text); return 'json' } catch { return head.startsWith('{') ? 'jsonl' : 'json' }
  }
  return 'csv'
}

export function detectSep(text) {
  const line = text.split(/\r?\n/, 1)[0] || ''
  let best = ','
  let max = 0
  for (const sep of [',', ';', '\t', '|']) {
    let n = 0
    let q = false
    for (const ch of line) { if (ch === '"') q = !q; else if (ch === sep && !q) n++ }
    if (n > max) { max = n; best = sep }
  }
  return best
}

function splitCsv(text, sep) {
  const rows = []
  let row = []
  let cell = ''
  let quoted = false
  let wasQuoted = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quoted) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++ } else quoted = false } else cell += ch
    } else if (ch === '"') { quoted = true; wasQuoted = true }
    else if (ch === sep) { row.push(wasQuoted ? { q: cell } : cell); cell = ''; wasQuoted = false }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      row.push(wasQuoted ? { q: cell } : cell); cell = ''; wasQuoted = false
      if (row.length > 1 || row[0] !== '') rows.push(row)
      row = []
    } else cell += ch
  }
  if (cell !== '' || wasQuoted || row.length) { row.push(wasQuoted ? { q: cell } : cell); rows.push(row) }
  return rows
}

const INT_RE = /^[-+]?\d+$/
const NUM_RE = /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/
const TRUE_S = new Set(['true', 'True', 'TRUE'])
const FALSE_S = new Set(['false', 'False', 'FALSE'])

/** Suy ra kiểu cột như khi đọc CSV thông thường: số nguyên, số thực, đúng/sai, còn lại là văn bản. */
function inferColumn(raw) {
  const vals = raw.filter((v) => v !== null)
  if (!vals.length) return { type: 'string', values: raw }
  // Giữ số 0 ở đầu (mã, số điện thoại): coi là văn bản
  // và dãy số quá dài (mã vạch, số tài khoản) để không bị làm tròn
  if (vals.some((v) => /^[-+]?0\d/.test(v.trim()) || /\d{16,}/.test(v))) return { type: 'string', values: raw }
  if (vals.every((v) => INT_RE.test(v.trim()))) return { type: 'int', values: raw.map((v) => (v === null ? null : Number(v))) }
  if (vals.every((v) => NUM_RE.test(v.trim()))) return { type: 'float', values: raw.map((v) => (v === null ? null : Number(v))) }
  if (vals.every((v) => TRUE_S.has(v) || FALSE_S.has(v))) return { type: 'bool', values: raw.map((v) => (v === null ? null : TRUE_S.has(v))) }
  return { type: 'string', values: raw }
}

export function uniqueNames(names) {
  const seen = new Map()
  return names.map((n, i) => {
    let name = String(n ?? '').trim() || `Cột ${i + 1}`
    if (seen.has(name)) { const k = seen.get(name) + 1; seen.set(name, k); name = `${name}.${k}` } else seen.set(name, 0)
    return name
  })
}

export function parseCsv(text, sep = ',', header = true) {
  const grid = splitCsv(text, sep)
  if (!grid.length) return { columns: [], rows: [] }
  const width = grid.reduce((m, r) => Math.max(m, r.length), 0)
  const head = header ? grid[0] : Array.from({ length: width }, (_, i) => `Cột ${i + 1}`)
  const body = header ? grid.slice(1) : grid
  const names = uniqueNames(head.map((c) => (typeof c === 'object' ? c.q : c)))
  while (names.length < width) names.push(`Cột ${names.length + 1}`)
  const columns = []
  const cols = names.map((_, j) => body.map((r) => {
    const c = r[j]
    if (c === undefined) return null
    if (typeof c === 'object') return c.q
    return c === '' ? null : c
  }))
  const typed = cols.map((raw) => inferColumn(raw))
  names.forEach((n, j) => columns.push({ name: n, type: typed[j].type }))
  const rows = body.map((_, i) => Object.fromEntries(names.map((n, j) => [n, typed[j].values[i]])))
  return { columns, rows }
}

function jsType(vals) {
  const v = vals.filter((x) => x !== null && x !== undefined)
  if (!v.length) return 'string'
  if (v.every((x) => typeof x === 'number')) return v.every(Number.isInteger) ? 'int' : 'float'
  if (v.every((x) => typeof x === 'boolean')) return 'bool'
  return 'string'
}

function fromRecords(records) {
  const objs = records.filter((r) => r && typeof r === 'object' && !Array.isArray(r))
  const names = [...new Set(objs.flatMap((r) => Object.keys(r)))]
  const rows = objs.map((r) => Object.fromEntries(names.map((n) => {
    const v = r[n]
    return [n, v === undefined ? null : v !== null && typeof v === 'object' ? JSON.stringify(v) : v]
  })))
  return { columns: names.map((n) => ({ name: n, type: jsType(rows.map((r) => r[n])) })), rows }
}

export function parseJson(text, recordPath = '') {
  let data = JSON.parse(text)
  if (recordPath) {
    for (const k of recordPath.split('.').map((s) => s.trim()).filter(Boolean)) {
      if (data == null || typeof data !== 'object' || !(k in data)) throw new Error(`Không có khoá "${k}" trong tệp JSON.`)
      data = data[k]
    }
  }
  if (!Array.isArray(data)) {
    const arr = data && typeof data === 'object' ? Object.values(data).find(Array.isArray) : null
    data = arr || [data]
  }
  return fromRecords(data)
}

export function parseJsonLines(text) {
  const records = []
  text.split(/\r?\n/).forEach((line, i) => {
    if (!line.trim()) return
    try { records.push(JSON.parse(line)) } catch { throw new Error(`Dòng ${i + 1} không phải JSON hợp lệ.`) }
  })
  return fromRecords(records)
}

/** Đọc nội dung tệp theo tuỳ chọn; trả về { table, format, sep }. */
export function parseFile(buffer, name, opts = {}) {
  const text = decode(buffer, opts.encoding)
  const format = !opts.format || opts.format === 'auto' ? detectFormat(name, text) : opts.format
  if (format === 'json') return { table: parseJson(text, opts.recordPath), format }
  if (format === 'jsonl') return { table: parseJsonLines(text), format }
  const sep = !opts.sep || opts.sep === 'auto' ? detectSep(text) : opts.sep
  return { table: parseCsv(text, sep, opts.header !== false), format, sep }
}
