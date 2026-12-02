import { fmtScalar } from './util'

export const OP_LABEL = {
  eq: '=', ne: '≠', gt: '>', ge: '≥', lt: '<', le: '≤',
  in: 'thuộc', not_in: 'không thuộc', is_null: 'là null', not_null: 'khác null', contains: 'chứa',
}

const list = (v) => (Array.isArray(v) ? v.join(', ') : v || '')
const short = (s, n = 48) => (s.length > n ? s.slice(0, n - 1) + '…' : s)

export function conditionText(c) {
  if (!c) return ''
  const op = OP_LABEL[c.op] || c.op || '?'
  if (c.op === 'is_null' || c.op === 'not_null') return `${c.column || '?'} ${op}`
  const v = Array.isArray(c.value) ? `[${c.value.map(fmtScalar).join(', ')}]` : fmtScalar(c.value)
  return `${c.column || '?'} ${op} ${v}`
}

export function stepSummary(step) {
  const p = step?.params || {}
  switch (step?.type) {
    case 'csv':
    case 'json':
      return p.path || 'chưa có đường dẫn'
    case 'sql': {
      const q = String(p.query || '').replace(/\s+/g, ' ').trim()
      const m = q.match(/\bfrom\s+([\w."]+)/i)
      if (!q) return 'chưa có câu truy vấn'
      return (m ? `FROM ${m[1]}` : short(q)) + (/:tenant_id\b/.test(q) ? ' · lọc theo tenant' : '')
    }
    case 'minio':
      return `${p.bucket || '?'}/${p.object_name || '?'}`
    case 'cast_types': {
      const cols = Object.entries(p.columns || {})
      return cols.length ? short(cols.map(([c, t]) => `${c}:${t}`).join(', ')) : 'chưa chọn cột'
    }
    case 'handle_nulls': {
      const parts = []
      if (p.fill_stat) parts.push(`điền thống kê ${Object.keys(p.fill_stat).join(', ')}`)
      if (p.fill) parts.push(`điền cố định ${Object.keys(p.fill).join(', ')}`)
      if (p.drop_subset) parts.push(`bỏ dòng thiếu ${list(p.drop_subset)}`)
      return parts.length ? short(parts.join(' · ')) : 'không có thao tác'
    }
    case 'drop_duplicates':
      return p.subset ? `theo ${list(p.subset)}` : 'so sánh mọi cột'
    case 'rename_columns': {
      const e = Object.entries(p.mapping || {})
      return e.length ? short(e.map(([a, b]) => `${a} → ${b}`).join(', ')) : 'chưa có ánh xạ'
    }
    case 'filter_rows': {
      const c = Array.isArray(p.conditions) ? p.conditions : []
      return c.length ? short(c.map(conditionText).join(' AND '), 60) : 'chưa có điều kiện'
    }
    case 'join': {
      const key = p.on ? list(p.on) : p.left_on ? `${list(p.left_on)} = ${list(p.right_on)}` : '?'
      return `${p.how || 'left'} join ${p.right?.type || '?'} · khoá ${key}`
    }
    case 'aggregate': {
      const n = Object.keys(p.aggs || {}).length
      return `nhóm theo ${list(p.group_by) || '?'} · ${n} chỉ số`
    }
    case 'parquet_minio':
      return `${p.bucket || '?'} / ${p.prefix ? p.prefix.replace(/\/+$/, '') + '/' : ''}<tenant>/…/${p.dataset || 'data'}.parquet`
    default:
      return step?.type ? '' : 'chưa chọn module'
  }
}
