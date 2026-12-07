/**
 * Bộ máy biến đổi dữ liệu chạy trong trình duyệt.
 * Bảng: { columns: [{ name, type }], rows: [{ [cột]: giá trị }] }
 * Kiểu cột: int | float | string | bool | datetime | date. Ngày giờ lưu dạng mili-giây UTC.
 */

export class StepError extends Error {}
const fail = (msg) => { throw new StepError(msg) }

export const isNull = (v) => v === null || v === undefined || (typeof v === 'number' && Number.isNaN(v))
const NUMERIC = new Set(['int', 'float'])
const TIME = new Set(['datetime', 'date'])

export const TYPE_LABEL = { int: 'Số nguyên', float: 'Số thực', string: 'Văn bản', bool: 'Đúng/Sai', datetime: 'Ngày giờ', date: 'Ngày' }

const col = (t, name) => t.columns.find((c) => c.name === name) || fail(`Không có cột "${name}".`)
const typeOf = (t, name) => col(t, name).type
const withColumns = (t, columns, rows) => ({ columns, rows })

// ---------- chuyển đổi giá trị ----------
const NUM_RE = /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/
function toNumber(v) {
  if (typeof v === 'number') return v
  if (typeof v === 'boolean') return v ? 1 : 0
  const s = String(v).trim()
  return NUM_RE.test(s) ? Number(s) : NaN
}

export function parseDate(v) {
  if (typeof v === 'number') return v
  const s = String(v).trim()
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?)?(Z)?$/)
  if (m) {
    const ms = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0), +((m[7] || '0').padEnd(3, '0').slice(0, 3)))
    const d = new Date(ms)
    return d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] ? ms : NaN
  }
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/)
  if (m) return Date.UTC(+m[3], +m[1] - 1, +m[2])
  const t = Date.parse(s)
  return Number.isNaN(t) ? NaN : t
}
const dayStart = (ms) => ms - (((ms % 86400000) + 86400000) % 86400000)

const z = (n, w = 2) => String(n).padStart(w, '0')
function fmtDate(ms, withTime) {
  const d = new Date(ms)
  const date = `${d.getUTCFullYear()}-${z(d.getUTCMonth() + 1)}-${z(d.getUTCDate())}`
  return withTime ? `${date} ${z(d.getUTCHours())}:${z(d.getUTCMinutes())}:${z(d.getUTCSeconds())}` : date
}

/** Định dạng giá trị để hiển thị / ghi tệp. */
export function formatValue(v, type, ctx = {}) {
  if (isNull(v)) return ''
  if (type === 'float' && typeof v === 'number') return Number.isInteger(v) ? v.toFixed(1) : String(v)
  if (type === 'bool') return v ? 'True' : 'False'
  if (TIME.has(type) && typeof v === 'number') return fmtDate(v, type === 'datetime' && ctx.withTime !== false)
  return String(v)
}
/** Cột ngày giờ mà mọi giá trị đều lúc 00:00:00 thì chỉ ghi phần ngày. */
export function timeContext(table) {
  const out = {}
  for (const c of table.columns) {
    if (c.type === 'datetime') out[c.name] = { withTime: table.rows.some((r) => !isNull(r[c.name]) && r[c.name] % 86400000 !== 0) }
  }
  return out
}

function compare(a, b) {
  if (typeof a === 'number' && typeof b === 'number') return a - b
  if (typeof a === 'boolean' && typeof b === 'boolean') return (a ? 1 : 0) - (b ? 1 : 0)
  const x = String(a), y = String(b)
  return x < y ? -1 : x > y ? 1 : 0
}
const keyOf = (v) => (isNull(v) ? '∅' : `${typeof v === 'number' ? 'n' : typeof v === 'boolean' ? 'b' : 's'}:${v}`)

// ---------- 1. Ép kiểu ----------
const TRUE_S = new Set(['true', '1', 'yes', 'y', 't'])
const FALSE_S = new Set(['false', '0', 'no', 'n', 'f'])

function castTypes(t, p) {
  const columns = p.columns || []
  if (!columns.length) fail('Chưa chọn cột cần ép kiểu.')
  const coerce = p.errors === 'coerce'
  const tokens = new Set(p.nullTokens || [])
  let rows = t.rows.map((r) => ({ ...r }))
  const cols = t.columns.map((c) => ({ ...c }))
  for (const { column, type, decimalComma, dayFirst } of columns) {
    const hint = { dec: !!decimalComma, day: !!dayFirst }
    if (!column) fail('Có dòng chưa chọn cột.')
    const c = cols.find((x) => x.name === column) || fail(`Không có cột "${column}".`)
    const bad = (v) => (coerce ? null : fail(`Cột "${column}": không chuyển được "${formatValue(v, c.type)}" sang ${TYPE_LABEL[type].toLowerCase()}.`))
    for (const r of rows) {
      let v = r[column]
      // Dữ liệu thô: bỏ khoảng trắng, "N/A"/"null" thành ô trống, rồi đổi số/ngày kiểu Việt Nam
      if (typeof v === 'string') {
        v = cleanText(v, tokens)
        if (v !== null && hint.dec) v = fromDecimalComma(v)
        if (v !== null && hint.day) v = fromDayFirst(v)
      }
      if (isNull(v)) { r[column] = null; continue }
      switch (type) {
        case 'int': {
          const n = toNumber(v)
          if (Number.isNaN(n)) { r[column] = bad(v); break }
          if (!Number.isInteger(n)) fail(`Cột "${column}": ${v} không phải số nguyên.`)
          r[column] = n
          break
        }
        case 'float': { const n = toNumber(v); r[column] = Number.isNaN(n) ? bad(v) : n; break }
        case 'string': r[column] = formatValue(v, c.type); break
        case 'bool': {
          const s = String(v).trim().toLowerCase()
          r[column] = TRUE_S.has(s) ? true : FALSE_S.has(s) ? false : bad(v)
          break
        }
        case 'datetime':
        case 'date': {
          const ms = parseDate(v)
          r[column] = Number.isNaN(ms) ? bad(v) : type === 'date' ? dayStart(ms) : ms
          break
        }
        default: fail(`Kiểu không hỗ trợ: ${type}`)
      }
    }
    c.type = type
  }
  return withColumns(t, cols, rows)
}

// ---------- 2. Xử lý giá trị thiếu ----------
function stat(values, kind, column, type) {
  const v = values.filter((x) => !isNull(x))
  if (!v.length) return null
  if (kind === 'mean' || kind === 'median') {
    if (!NUMERIC.has(type)) fail(`"${kind === 'mean' ? 'Trung bình' : 'Trung vị'}" chỉ dùng cho cột số (${column}).`)
    if (kind === 'mean') return v.reduce((a, b) => a + b, 0) / v.length
    const s = [...v].sort((a, b) => a - b)
    const m = Math.floor(s.length / 2)
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
  }
  if (kind === 'min') return v.reduce((a, b) => (compare(a, b) <= 0 ? a : b))
  if (kind === 'max') return v.reduce((a, b) => (compare(a, b) >= 0 ? a : b))
  const freq = new Map()
  for (const x of v) freq.set(keyOf(x), { x, n: (freq.get(keyOf(x))?.n || 0) + 1 })
  let top = 0
  for (const f of freq.values()) top = Math.max(top, f.n)
  return [...freq.values()].filter((f) => f.n === top).map((f) => f.x).sort(compare)[0]
}

function coerceInput(v, type, column) {
  if (v === '' || v === undefined) return null
  if (NUMERIC.has(type)) { const n = toNumber(v); if (Number.isNaN(n)) fail(`Cột "${column}" là cột số, "${v}" không phải số.`); return n }
  if (TIME.has(type)) { const ms = parseDate(v); if (Number.isNaN(ms)) fail(`Cột "${column}" là cột ngày, "${v}" không phải ngày hợp lệ.`); return ms }
  if (type === 'bool') { const s = String(v).toLowerCase(); if (TRUE_S.has(s)) return true; if (FALSE_S.has(s)) return false; fail(`Cột "${column}" là cột Đúng/Sai.`) }
  return String(v)
}

function handleNulls(t, p) {
  const fillStat = p.fillStat || []
  const fill = p.fill || []
  const drop = p.dropColumns || []
  if (!fillStat.length && !fill.length && !drop.length) fail('Chưa chọn cách xử lý nào.')
  let rows = t.rows.map((r) => ({ ...r }))
  const cols = t.columns.map((c) => ({ ...c }))
  for (const { column, stat: kind } of fillStat) {
    const type = typeOf(t, column)
    const val = stat(rows.map((r) => r[column]), kind, column, type)
    for (const r of rows) if (isNull(r[column])) r[column] = val
    const c = cols.find((x) => x.name === column)
    if (c.type === 'int' && kind === 'mean' && !Number.isInteger(val)) c.type = 'float'
  }
  for (const { column, value } of fill) {
    const type = typeOf(t, column)
    const val = coerceInput(value, type, column)
    for (const r of rows) if (isNull(r[column])) r[column] = val
  }
  if (drop.length) {
    drop.forEach((c) => col(t, c))
    rows = rows.filter((r) => (p.dropHow === 'all' ? !drop.every((c) => isNull(r[c])) : !drop.some((c) => isNull(r[c]))))
  }
  return withColumns(t, cols, rows)
}

// ---------- 3. Loại trùng ----------
function dropDuplicates(t, p) {
  const subset = p.columns?.length ? p.columns : t.columns.map((c) => c.name)
  subset.forEach((c) => col(t, c))
  const key = (r) => subset.map((c) => keyOf(r[c])).join('|')
  const counts = new Map()
  t.rows.forEach((r) => { const k = key(r); counts.set(k, (counts.get(k) || 0) + 1) })
  const keep = p.keep || 'first'
  if (keep === 'none') return withColumns(t, t.columns, t.rows.filter((r) => counts.get(key(r)) === 1))
  const seen = new Set()
  const src = keep === 'last' ? [...t.rows].reverse() : t.rows
  const out = []
  for (const r of src) { const k = key(r); if (!seen.has(k)) { seen.add(k); out.push(r) } }
  return withColumns(t, t.columns, keep === 'last' ? out.reverse() : out)
}

// ---------- 4. Đổi tên cột ----------
function renameColumns(t, p) {
  const map = (p.mapping || []).filter((m) => m.from)
  if (!map.length) fail('Chưa có cột nào cần đổi tên.')
  const m = new Map()
  for (const { from, to } of map) {
    col(t, from)
    if (!String(to || '').trim()) fail(`Chưa nhập tên mới cho cột "${from}".`)
    m.set(from, String(to).trim())
  }
  const names = t.columns.map((c) => m.get(c.name) || c.name)
  const dup = names.find((n, i) => names.indexOf(n) !== i)
  if (dup) fail(`Sau khi đổi tên có hai cột cùng tên "${dup}".`)
  return {
    columns: t.columns.map((c) => ({ ...c, name: m.get(c.name) || c.name })),
    rows: t.rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [m.get(k) || k, v]))),
  }
}

// ---------- 5. Lọc dòng ----------
export const OPS = [
  ['eq', 'bằng'], ['ne', 'khác'], ['gt', 'lớn hơn'], ['ge', 'lớn hơn hoặc bằng'], ['lt', 'nhỏ hơn'], ['le', 'nhỏ hơn hoặc bằng'],
  ['in', 'thuộc danh sách'], ['not_in', 'không thuộc danh sách'], ['contains', 'chứa chuỗi'], ['is_null', 'bị trống'], ['not_null', 'không trống'],
]
export const NO_VALUE_OPS = new Set(['is_null', 'not_null'])
export const LIST_OPS = new Set(['in', 'not_in'])

function filterRows(t, p) {
  const conds = p.conditions || []
  if (!conds.length) fail('Chưa có điều kiện lọc.')
  const tests = conds.map((c, i) => {
    if (!c.column) fail(`Điều kiện ${i + 1} chưa chọn cột.`)
    const type = typeOf(t, c.column)
    if (NO_VALUE_OPS.has(c.op)) return (r) => (c.op === 'is_null' ? isNull(r[c.column]) : !isNull(r[c.column]))
    if (c.op === 'contains') {
      const needle = String(c.value ?? '')
      return (r) => !isNull(r[c.column]) && formatValue(r[c.column], type).includes(needle)
    }
    if (LIST_OPS.has(c.op)) {
      const list = String(c.value ?? '').split(',').map((s) => s.trim()).filter((s) => s !== '').map((s) => keyOf(coerceInput(s, type, c.column)))
      if (!list.length) fail(`Điều kiện ${i + 1} chưa có giá trị.`)
      const set = new Set(list)
      return (r) => (c.op === 'in' ? set.has(keyOf(r[c.column])) : !set.has(keyOf(r[c.column])))
    }
    if (c.value === '' || c.value === undefined) fail(`Điều kiện ${i + 1} chưa có giá trị.`)
    const x = coerceInput(c.value, type, c.column)
    return (r) => {
      const v = r[c.column]
      if (isNull(v)) return c.op === 'ne'
      const d = compare(v, x)
      return { eq: d === 0, ne: d !== 0, gt: d > 0, ge: d >= 0, lt: d < 0, le: d <= 0 }[c.op]
    }
  })
  return withColumns(t, t.columns, t.rows.filter((r) => tests.every((f) => f(r))))
}

// ---------- 6. Ghép bảng ----------
function joinTables(left, p, datasets) {
  const right = datasets[p.right]
  if (!p.right) fail('Chưa chọn dữ liệu cần ghép.')
  if (!right) fail('Dữ liệu ghép chưa sẵn sàng.')
  const lk = p.sameKeys !== false ? p.keys || [] : p.leftKeys || []
  const rk = p.sameKeys !== false ? p.keys || [] : p.rightKeys || []
  if (!lk.length || lk.length !== rk.length) fail('Chưa chọn đủ cột khoá ở hai bảng.')
  lk.forEach((k) => col(left, k)); rk.forEach((k) => col(right, k))
  lk.forEach((k, i) => {
    const a = typeOf(left, k), b = typeOf(right, rk[i])
    if (NUMERIC.has(a) !== NUMERIC.has(b)) fail(`Không ghép được: "${k}" là ${TYPE_LABEL[a].toLowerCase()}, "${rk[i]}" là ${TYPE_LABEL[b].toLowerCase()}.`)
  })
  const [sl, sr] = [p.suffixLeft ?? '', p.suffixRight ?? '_right']
  const same = p.sameKeys !== false
  const rightCols = right.columns.filter((c) => !(same && rk.includes(c.name)))
  const leftNames = new Set(left.columns.map((c) => c.name))
  const rightNames = new Set(rightCols.map((c) => c.name))
  const lName = (n) => (rightNames.has(n) && !(same && lk.includes(n)) ? n + sl : n)
  const rName = (n) => (leftNames.has(n) ? n + sr : n)
  if (sl === sr && [...rightNames].some((n) => leftNames.has(n))) fail('Hai hậu tố phải khác nhau vì có cột trùng tên.')
  const columns = [...left.columns.map((c) => ({ ...c, name: lName(c.name) })), ...rightCols.map((c) => ({ ...c, name: rName(c.name) }))]
  const kl = (r) => lk.map((k) => keyOf(r[k])).join('|')
  const kr = (r) => rk.map((k) => keyOf(r[k])).join('|')
  const index = new Map()
  right.rows.forEach((r, i) => { const k = kr(r); if (!index.has(k)) index.set(k, []); index.get(k).push(i) })
  const build = (l, r) => {
    const o = {}
    for (const c of left.columns) o[lName(c.name)] = l ? l[c.name] : null
    if (!l && r && same) lk.forEach((k, i) => { o[lName(k)] = r[rk[i]] })
    for (const c of rightCols) o[rName(c.name)] = r ? r[c.name] : null
    return o
  }
  const how = p.how || 'left'
  const rows = []
  if (how === 'right') {
    const lindex = new Map()
    left.rows.forEach((r) => { const k = kl(r); if (!lindex.has(k)) lindex.set(k, []); lindex.get(k).push(r) })
    for (const r of right.rows) {
      const m = lindex.get(kr(r))
      if (m) m.forEach((l) => rows.push(build(l, r)))
      else rows.push(build(null, r))
    }
  } else {
    const used = new Set()
    for (const l of left.rows) {
      const m = index.get(kl(l))
      if (m) m.forEach((i) => { used.add(i); rows.push(build(l, right.rows[i])) })
      else if (how === 'left' || how === 'outer') rows.push(build(l, null))
    }
    if (how === 'outer') right.rows.forEach((r, i) => { if (!used.has(i)) rows.push(build(null, r)) })
  }
  return { columns, rows }
}

// ---------- 7. Tổng hợp ----------
export const AGG_FUNCS = [
  ['sum', 'Tổng'], ['mean', 'Trung bình'], ['count', 'Đếm'], ['nunique', 'Đếm khác nhau'], ['min', 'Nhỏ nhất'], ['max', 'Lớn nhất'],
  ['median', 'Trung vị'], ['std', 'Độ lệch chuẩn'], ['first', 'Giá trị đầu'], ['last', 'Giá trị cuối'],
]

function aggregate(t, p) {
  const by = p.groupBy || []
  const metrics = p.metrics || []
  if (!by.length) fail('Chưa chọn cột nhóm.')
  if (!metrics.length) fail('Chưa có chỉ số nào.')
  by.forEach((c) => col(t, c))
  metrics.forEach((m, i) => {
    if (!m.name?.trim()) fail(`Chỉ số ${i + 1} chưa có tên.`)
    if (!m.column) fail(`Chỉ số "${m.name}" chưa chọn cột.`)
    const type = typeOf(t, m.column)
    if (['sum', 'mean', 'median', 'std'].includes(m.func) && !NUMERIC.has(type)) fail(`Chỉ số "${m.name}": cột "${m.column}" không phải cột số.`)
  })
  const groups = new Map()
  for (const r of t.rows) {
    const k = by.map((c) => keyOf(r[c])).join('|')
    if (!groups.has(k)) groups.set(k, { key: by.map((c) => r[c]), rows: [] })
    groups.get(k).rows.push(r)
  }
  const sorted = [...groups.values()].sort((a, b) => {
    for (let i = 0; i < by.length; i++) {
      const x = a.key[i], y = b.key[i]
      if (isNull(x) || isNull(y)) { if (isNull(x) !== isNull(y)) return isNull(x) ? 1 : -1; continue }
      const d = compare(x, y)
      if (d) return d
    }
    return 0
  })
  const calc = (vals, fn) => {
    const v = vals.filter((x) => !isNull(x))
    switch (fn) {
      case 'sum': return v.reduce((a, b) => a + b, 0)
      case 'mean': return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null
      case 'count': return v.length
      case 'nunique': return new Set(v.map(keyOf)).size
      case 'min': return v.length ? v.reduce((a, b) => (compare(a, b) <= 0 ? a : b)) : null
      case 'max': return v.length ? v.reduce((a, b) => (compare(a, b) >= 0 ? a : b)) : null
      case 'median': { if (!v.length) return null; const s = [...v].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2 }
      case 'std': {
        if (v.length < 2) return null
        const mean = v.reduce((a, b) => a + b, 0) / v.length
        return Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / (v.length - 1))
      }
      case 'first': return v.length ? v[0] : null
      case 'last': return v.length ? v[v.length - 1] : null
      default: return fail(`Phép tính không hỗ trợ: ${fn}`)
    }
  }
  const outType = (m) => {
    const src = typeOf(t, m.column)
    if (['count', 'nunique'].includes(m.func)) return 'int'
    if (['mean', 'median', 'std'].includes(m.func)) return 'float'
    if (m.func === 'sum') return src === 'int' ? 'int' : 'float'
    return src
  }
  const names = [...by, ...metrics.map((m) => m.name.trim())]
  const dup = names.find((n, i) => names.indexOf(n) !== i)
  if (dup) fail(`Trùng tên cột kết quả "${dup}".`)
  return {
    columns: [...by.map((c) => ({ ...col(t, c) })), ...metrics.map((m) => ({ name: m.name.trim(), type: outType(m) }))],
    rows: sorted.map((g) => ({
      ...Object.fromEntries(by.map((c, i) => [c, g.key[i]])),
      ...Object.fromEntries(metrics.map((m) => [m.name.trim(), calc(g.rows.map((r) => r[m.column]), m.func)])),
    })),
  }
}

// ---------- 0. Chuẩn hoá giá trị (bước đọc dữ liệu) ----------
/** Bỏ khoảng trắng thừa; chuỗi rỗng hoặc ký hiệu thiếu ("N/A", "null"…) thành ô trống. */
export function cleanText(v, tokens) {
  const s = v.trim().replace(/[ \t ]+/g, ' ')
  return s === '' || tokens.has(s) ? null : s
}
/** "1.234,5" -> "1234.5" (số kiểu Việt Nam). */
export const fromDecimalComma = (s) => s.replace(/\./g, '').replace(',', '.')
/** "29/11/2026 08:30" -> "2026-11-29 08:30" (ngày trước, tháng sau). */
export function fromDayFirst(s) {
  const m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(.*)$/)
  return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}${m[4]}` : s
}

function normalizeValues(t, p) {
  const tokens = new Set(p.nullTokens || [])
  const drop = new Set(p.dropColumns || [])
  const dec = new Set(p.decimalComma || [])
  const dayFirst = new Set(p.dayFirst || [])
  const cols = t.columns.filter((c) => !drop.has(c.name))
  if (!cols.length) return { columns: [], rows: [] }
  const rows = t.rows.map((r) => {
    const o = {}
    for (const c of cols) {
      let v = r[c.name]
      if (typeof v === 'string') {
        v = cleanText(v, tokens)
        if (v !== null && dec.has(c.name)) v = fromDecimalComma(v)
        if (v !== null && dayFirst.has(c.name)) v = fromDayFirst(v)
      }
      o[c.name] = v
    }
    return o
  })
  return { columns: cols.map((c) => ({ ...c })), rows }
}

// ---------- chạy luồng ----------
const APPLY = {
  normalize_values: normalizeValues,
  cast_types: castTypes,
  handle_nulls: handleNulls,
  drop_duplicates: dropDuplicates,
  rename_columns: renameColumns,
  filter_rows: filterRows,
  join: joinTables,
  aggregate,
}

/** Áp dụng một bước lên bảng (ném StepError nếu lỗi). */
export function applyStep(table, step, datasets = {}) {
  const f = APPLY[step.type]
  if (!f) fail(`Bước không hỗ trợ: ${step.type}`)
  return f(table, step.params || {}, datasets)
}

/** Chạy lần lượt các bước; dừng ở bước lỗi. Kết quả từng bước: { id, status, table?, error?, rowsIn, rowsOut, ms } */
export function runSteps(input, steps, datasets = {}) {
  const results = []
  let cur = input
  let broken = false
  for (const s of steps) {
    if (broken) { results.push({ id: s.id, status: 'blocked' }); continue }
    if (s.disabled) { results.push({ id: s.id, status: 'skipped', table: cur, rowsIn: cur.rows.length, rowsOut: cur.rows.length }); continue }
    const t0 = performance.now()
    try {
      const out = APPLY[s.type](cur, s.params || {}, datasets)
      results.push({ id: s.id, status: 'ok', table: out, rowsIn: cur.rows.length, rowsOut: out.rows.length, ms: performance.now() - t0 })
      cur = out
    } catch (e) {
      results.push({ id: s.id, status: 'error', error: e instanceof StepError ? e.message : `Lỗi xử lý: ${e.message}`, rowsIn: cur.rows.length })
      broken = true
    }
  }
  return { results, output: broken ? null : cur }
}

// ---------- xuất tệp ----------
export function toCsv(table, { sep = ',', bom = false } = {}) {
  const ctx = timeContext(table)
  const q = (s) => (/["\r\n]/.test(s) || s.includes(sep) ? `"${s.replace(/"/g, '""')}"` : s)
  const lines = [table.columns.map((c) => q(c.name)).join(sep)]
  for (const r of table.rows) lines.push(table.columns.map((c) => q(formatValue(r[c.name], c.type, ctx[c.name]))).join(sep))
  return (bom ? '﻿' : '') + lines.join('\r\n') + '\r\n'
}

function jsonValue(v, type, ctx) {
  if (isNull(v)) return null
  if (TIME.has(type)) return formatValue(v, type, ctx)
  return v
}
export function toJson(table, lines = false) {
  const ctx = timeContext(table)
  const recs = table.rows.map((r) => Object.fromEntries(table.columns.map((c) => [c.name, jsonValue(r[c.name], c.type, ctx[c.name])])))
  return lines ? recs.map((x) => JSON.stringify(x)).join('\n') + '\n' : JSON.stringify(recs, null, 2) + '\n'
}

/** Thống kê nhanh từng cột: số ô trống, số giá trị khác nhau. */
export function profile(table) {
  return table.columns.map((c) => {
    let nulls = 0
    const distinct = new Set()
    for (const r of table.rows) { const v = r[c.name]; if (isNull(v)) nulls++; else if (distinct.size < 10000) distinct.add(keyOf(v)) }
    return { ...c, nulls, distinct: distinct.size }
  })
}
