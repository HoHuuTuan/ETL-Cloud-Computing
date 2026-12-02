import { useEffect, useRef, useState } from 'react'
import Icon from './Icon'
import { IconButton } from './ui'
import { fmtScalar, parseScalar, stableStringify, cx } from '../lib/util'
import { paramLabel } from '../lib/labels'

const NULL_OPS = new Set(['is_null', 'not_null'])
const LIST_OPS = new Set(['in', 'not_in'])

/** Chọn widget theo hình dạng của schema tham số. */
export function widgetFor(name, s) {
  if (!s) return 'string'
  if (s.$ref) return 'step'
  if (s.enum) return 'enum'
  if (s.oneOf) return 'strOrList'
  if (s.type === 'boolean') return 'bool'
  if (s.type === 'array') {
    if (s.items?.type === 'object') return 'conditions'
    if (s.minItems === 2 && s.maxItems === 2) return 'pair'
    return 'strList'
  }
  if (s.type === 'object') {
    const ap = s.additionalProperties
    if (ap && ap.prefixItems) return 'aggs'
    if (ap && ap.enum) return 'mapEnum'
    if (ap && ap.type === 'string') return 'mapStr'
    return 'mapAny'
  }
  if (name === 'query') return 'sql'
  return 'string'
}

export function TextInput({ value, onChange, placeholder, mono = true, invalid, ...rest }) {
  return (
    <input className={cx('input', mono && 'mono', invalid && 'invalid')} value={value ?? ''} placeholder={placeholder}
      onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value)} spellCheck={false} {...rest} />
  )
}

export function EnumSelect({ options, value, onChange, defaultValue, allowEmpty = true, emptyLabel, invalid }) {
  const idx = options.findIndex((o) => o === value)
  return (
    <select className={cx('input', invalid && 'invalid')} value={idx < 0 ? '' : String(idx)}
      onChange={(e) => onChange(e.target.value === '' ? undefined : options[Number(e.target.value)])}>
      {(allowEmpty || idx < 0) && (
        <option value="">{emptyLabel || (defaultValue !== undefined ? `Mặc định (${fmtScalar(defaultValue)})` : 'Mặc định')}</option>
      )}
      {options.map((o, i) => <option key={i} value={i}>{fmtScalar(o)}</option>)}
    </select>
  )
}

export function TagInput({ value = [], onChange, placeholder, parse = (s) => s, invalid }) {
  const [draft, setDraft] = useState('')
  const commit = () => {
    const parts = draft.split(',').map((s) => s.trim()).filter(Boolean)
    if (!parts.length) return
    onChange([...value, ...parts.map(parse)])
    setDraft('')
  }
  return (
    <div className={cx('tags', invalid && 'invalid')} onClick={(e) => e.currentTarget.querySelector('input')?.focus()}>
      {value.map((v, i) => (
        <span className="tag" key={i}>
          <span>{fmtScalar(v) === '' ? '""' : fmtScalar(v)}</span>
          <button type="button" aria-label="Bỏ" onClick={() => onChange(value.filter((_, j) => j !== i))}>
            <Icon name="x" size={11} strokeWidth={2} />
          </button>
        </span>
      ))}
      <input value={draft} placeholder={value.length ? '' : placeholder} spellCheck={false}
        onChange={(e) => setDraft(e.target.value)} onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); commit() }
          else if (e.key === 'Backspace' && !draft && value.length) onChange(value.slice(0, -1))
        }} />
    </div>
  )
}

export function ScalarInput({ value, onChange, placeholder, disabled }) {
  const [text, setText] = useState(fmtScalar(value))
  useEffect(() => {
    const parsed = text === '' ? undefined : parseScalar(text)
    if (stableStringify(parsed) !== stableStringify(value)) setText(fmtScalar(value))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value])
  return (
    <input className="input mono" value={text} placeholder={placeholder} disabled={disabled} spellCheck={false}
      onChange={(e) => { setText(e.target.value); onChange(e.target.value === '' ? undefined : parseScalar(e.target.value)) }} />
  )
}

/** Trình sửa ánh xạ {khoá: giá_trị}; giữ được dòng đang nhập dở (khoá rỗng). */
export function KeyValueEditor({ value, onChange, keyPlaceholder = 'tên cột', renderValue, emptyValue = '', addLabel = 'Thêm dòng', header }) {
  const toRows = (v) => Object.entries(v || {}).map(([k, val]) => ({ k, v: val }))
  const [rows, setRows] = useState(() => toRows(value))
  const last = useRef(stableStringify(value || {}))
  useEffect(() => {
    const s = stableStringify(value || {})
    if (s !== last.current) { setRows(toRows(value)); last.current = s }
  }, [value])
  const emit = (next) => {
    setRows(next)
    const obj = {}
    next.forEach((r) => { if (r.k.trim() !== '') obj[r.k.trim()] = r.v })
    last.current = stableStringify(obj)
    onChange(Object.keys(obj).length ? obj : undefined)
  }
  return (
    <div className="kv">
      {header && rows.length > 0 && <div className="kv-row kv-header">{header}<span /></div>}
      {rows.map((r, i) => (
        <div className="kv-row" key={i}>
          <input className="input mono" value={r.k} placeholder={keyPlaceholder} spellCheck={false}
            onChange={(e) => emit(rows.map((x, j) => (j === i ? { ...x, k: e.target.value } : x)))} />
          {renderValue(r.v, (v) => emit(rows.map((x, j) => (j === i ? { ...x, v } : x))))}
          <IconButton icon="x" title="Xoá dòng" onClick={() => emit(rows.filter((_, j) => j !== i))} />
        </div>
      ))}
      <button type="button" className="link-btn" onClick={() => emit([...rows, { k: '', v: structuredCloneSafe(emptyValue) }])}>
        <Icon name="plus" size={13} /> {addLabel}
      </button>
    </div>
  )
}
const structuredCloneSafe = (v) => (v && typeof v === 'object' ? JSON.parse(JSON.stringify(v)) : v)

export function ConditionsEditor({ value, onChange, ops }) {
  const rows = Array.isArray(value) ? value : []
  const emit = (next) => onChange(next.length ? next : undefined)
  const set = (i, patch) => emit(rows.map((r, j) => {
    if (j !== i) return r
    const n = { ...r, ...patch }
    if (NULL_OPS.has(n.op)) delete n.value
    if (LIST_OPS.has(n.op) && n.value !== undefined && !Array.isArray(n.value)) n.value = [n.value]
    if (!LIST_OPS.has(n.op) && Array.isArray(n.value)) n.value = n.value[0]
    if (n.value === undefined) delete n.value
    if (n.column === undefined) n.column = ''
    return n
  }))
  return (
    <div className="kv conditions">
      {rows.length > 0 && <div className="kv-row kv-header cond-row"><span>Cột</span><span>Phép so sánh</span><span>Giá trị</span><span /></div>}
      {rows.map((c, i) => (
        <div className="kv-row cond-row" key={i}>
          <input className="input mono" value={c.column ?? ''} placeholder="cột" spellCheck={false}
            onChange={(e) => set(i, { column: e.target.value })} />
          <EnumSelect options={ops} value={c.op} allowEmpty={false} onChange={(op) => set(i, { op })} />
          {NULL_OPS.has(c.op)
            ? <input className="input" disabled placeholder="không cần giá trị" />
            : LIST_OPS.has(c.op)
              ? <TagInput value={Array.isArray(c.value) ? c.value : []} parse={parseScalar} placeholder="giá trị, Enter"
                onChange={(v) => set(i, { value: v.length ? v : undefined })} />
              : <ScalarInput value={c.value} placeholder="giá trị" onChange={(v) => set(i, { value: v })} />}
          <IconButton icon="x" title="Xoá điều kiện" onClick={() => emit(rows.filter((_, j) => j !== i))} />
        </div>
      ))}
      <button type="button" className="link-btn" onClick={() => emit([...rows, { column: '', op: 'eq', value: '' }])}>
        <Icon name="plus" size={13} /> Thêm điều kiện
      </button>
    </div>
  )
}

const PLACEHOLDERS = {
  path: 'sample_data/{{tenant_id}}_orders.csv',
  url: '${SOURCE_DB_URL}',
  bucket: 'curated',
  object_name: 'customers/{{tenant_id}}.csv',
  endpoint: 'bỏ trống = MINIO_ENDPOINT',
  access_key: '${MINIO_ACCESS_KEY}',
  secret_key: '${MINIO_SECRET_KEY}',
  dataset: 'data',
  sep: ',',
  encoding: 'utf-8',
}
const TOKEN_FIELDS = new Set(['path', 'object_name'])

/** Một tham số của module: nhãn + điều khiển + mô tả + lỗi. */
export function ParamField({ name, schema: s, required, value, onChange, errors = [], renderStep }) {
  const w = widgetFor(name, s)
  const invalid = errors.length > 0
  let control
  switch (w) {
    case 'enum':
      control = <EnumSelect options={s.enum} value={value} onChange={onChange} defaultValue={s.default} invalid={invalid} />
      break
    case 'bool':
      control = <EnumSelect options={[true, false]} value={value} onChange={onChange} defaultValue={s.default}
        emptyLabel={s.default === undefined ? 'Mặc định (theo môi trường)' : undefined} invalid={invalid} />
      break
    case 'strOrList': {
      const arr = value === undefined ? [] : Array.isArray(value) ? value : [value]
      control = <TagInput value={arr} invalid={invalid} placeholder="tên cột, Enter để thêm"
        onChange={(a) => onChange(a.length === 0 ? undefined : a.length === 1 ? a[0] : a)} />
      break
    }
    case 'strList':
      control = <TagInput value={Array.isArray(value) ? value : []} invalid={invalid} placeholder="tên cột, Enter để thêm"
        onChange={(a) => onChange(a.length ? a : undefined)} />
      break
    case 'pair': {
      const d = s.default || ['', '']
      const cur = Array.isArray(value) ? value : null
      const set = (i, v) => {
        const next = [...(cur || d)]
        next[i] = v
        onChange(next[0] === d[0] && next[1] === d[1] ? undefined : next)
      }
      control = (
        <div className="pair">
          <label><span>trái</span><input className="input mono" value={(cur || d)[0]} onChange={(e) => set(0, e.target.value)} /></label>
          <label><span>phải</span><input className="input mono" value={(cur || d)[1]} onChange={(e) => set(1, e.target.value)} /></label>
        </div>
      )
      break
    }
    case 'conditions': {
      const ops = s.items?.properties?.op?.enum || []
      control = <ConditionsEditor value={value} onChange={onChange} ops={ops} />
      break
    }
    case 'aggs': {
      const fns = s.additionalProperties.prefixItems?.[1]?.enum || []
      control = (
        <KeyValueEditor value={value} onChange={onChange} keyPlaceholder="cột kết quả" addLabel="Thêm chỉ số"
          emptyValue={['', fns[0]]}
          header={<><span>Cột kết quả</span><span>Cột nguồn · hàm</span></>}
          renderValue={(v, set) => (
            <div className="pair-inline">
              <input className="input mono" value={v?.[0] ?? ''} placeholder="cột nguồn" spellCheck={false}
                onChange={(e) => set([e.target.value, v?.[1] ?? fns[0]])} />
              <EnumSelect options={fns} value={v?.[1]} allowEmpty={false} onChange={(fn) => set([v?.[0] ?? '', fn])} />
            </div>
          )} />
      )
      break
    }
    case 'mapEnum': {
      const opts = s.additionalProperties.enum
      control = (
        <KeyValueEditor value={value} onChange={onChange} emptyValue={opts[0]} addLabel="Thêm cột"
          renderValue={(v, set) => <EnumSelect options={opts} value={v} allowEmpty={false} onChange={set} />} />
      )
      break
    }
    case 'mapStr':
      control = (
        <KeyValueEditor value={value} onChange={onChange} addLabel="Thêm dòng"
          keyPlaceholder={name === 'mapping' ? 'tên cũ' : 'tên cột'}
          renderValue={(v, set) => (
            <input className="input mono" value={v ?? ''} spellCheck={false}
              placeholder={name === 'mapping' ? 'tên mới' : 'kiểu pandas, vd Int64'} onChange={(e) => set(e.target.value)} />
          )} />
      )
      break
    case 'mapAny':
      control = (
        <KeyValueEditor value={value} onChange={onChange} addLabel="Thêm dòng" keyPlaceholder={name === 'params' ? 'tên bind param' : 'tên cột'}
          renderValue={(v, set) => <ScalarInput value={v} onChange={set} placeholder="giá trị" />} />
      )
      break
    case 'step':
      control = renderStep ? renderStep() : null
      break
    case 'sql':
      control = (
        <textarea className={cx('input mono sql', invalid && 'invalid')} rows={6} value={value ?? ''} spellCheck={false}
          placeholder={'SELECT ...\nFROM orders\nWHERE tenant_id = :tenant_id'}
          onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value)} />
      )
      break
    default:
      control = (
        <div className="text-with-tokens">
          <TextInput value={value} onChange={onChange} invalid={invalid}
            placeholder={s.default !== undefined && s.default !== '' ? String(s.default) : PLACEHOLDERS[name] || ''} />
          {TOKEN_FIELDS.has(name) && (
            <div className="tokens">
              {['{{tenant_id}}', '{{run_date}}'].map((t) => (
                <button key={t} type="button" className="token" title={`Chèn ${t}`}
                  onClick={() => onChange((value || '') + t)}>{t}</button>
              ))}
            </div>
          )}
        </div>
      )
  }

  return (
    <div className={cx('field', w === 'step' && 'field-wide')}>
      <label className="field-label" title={s.description || undefined}>
        {paramLabel(name)}{required && <span className="req" aria-label="bắt buộc">*</span>}
      </label>
      <div className="field-control">
        {control}
        {errors.map((e, i) => <p key={i} className="field-error"><Icon name="error" size={14} />{e.message}</p>)}
      </div>
    </div>
  )
}
