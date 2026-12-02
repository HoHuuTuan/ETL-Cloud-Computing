import { MODULES, getModule } from '../lib/contract'
import { moduleName } from '../lib/labels'
import { isEmptyValue, fmtScalar, cx } from '../lib/util'
import { ParamField } from './fields'
import { IconButton } from './ui'
import Icon from './Icon'

export default function StepForm({ kind, step, onChange, basePath, errors = [], nested = false }) {
  const mod = getModule(kind, step?.type)
  const params = step?.params && typeof step.params === 'object' ? step.params : {}
  const paramsPath = `${basePath}/params`
  const props = mod?.properties || {}

  const emit = (type, nextParams) => {
    const m = getModule(kind, type)
    const out = { type }
    if (!isEmptyValue(nextParams) || m?.needsParams) out.params = nextParams || {}
    onChange(out)
  }
  const setType = (type) => {
    const m = getModule(kind, type)
    const keep = {}
    for (const [k, v] of Object.entries(params)) if (m?.properties[k]) keep[k] = v
    emit(type, keep)
  }
  const setParam = (k, v) => {
    const next = { ...params }
    if (isEmptyValue(v)) delete next[k]
    else next[k] = v
    emit(step.type, next)
  }

  const fieldErrors = (k) => errors.filter((e) =>
    (e.path === paramsPath && e.field === k) || e.path === `${paramsPath}/${k}` || e.path.startsWith(`${paramsPath}/${k}/`))
  const stepErrors = errors.filter((e) =>
    (e.path === basePath && e.field !== 'params') ||
    (e.path === basePath && e.field === 'params' && !mod) ||
    (e.path === paramsPath && !(e.field && props[e.field])) ||
    (e.path === `${basePath}/type`))
  const unknown = Object.keys(params).filter((k) => !props[k])
  const ordered = mod
    ? Object.entries(props).sort(([a], [b]) => (mod.required.includes(b) ? 1 : 0) - (mod.required.includes(a) ? 1 : 0))
    : []
  const errorsFor = (k, s) => (s.$ref ? errors.filter((e) => e.path === paramsPath && e.field === k) : fieldErrors(k))

  return (
    <div className={cx('step-form', nested && 'step-form-nested')}>
      <div className="field">
        <label className="field-label">Loại<span className="req">*</span></label>
        <div className="field-control">
          <select className={cx('input', !mod && 'invalid')} value={mod ? step.type : ''} onChange={(e) => setType(e.target.value)}>
            {!mod && <option value="">{step?.type ? `${step.type} (không hợp lệ)` : 'Chọn…'}</option>}
            {MODULES[kind].map((m) => <option key={m.name} value={m.name}>{moduleName(m.name)}</option>)}
          </select>
        </div>
      </div>

      {stepErrors.length > 0 && (
        <div className="step-errors">
          {stepErrors.map((e, i) => <p key={i} className="field-error"><Icon name="error" size={13} />{e.field && e.path !== paramsPath ? `${e.field}: ` : ''}{e.message}</p>)}
        </div>
      )}

      {mod && ordered.length === 0 && <p className="field-none">Không có thuộc tính.</p>}

      {mod && ordered.map(([k, s]) => (
        <ParamField key={k} name={k} schema={s} required={mod.required.includes(k)} value={params[k]}
          onChange={(v) => setParam(k, v)} errors={errorsFor(k, s)}
          renderStep={() => (
            <StepForm kind="extractor" nested step={params[k] || { type: '' }} basePath={`${paramsPath}/${k}`} errors={errors}
              onChange={(v) => setParam(k, v.type ? v : undefined)} />
          )} />
      ))}

      {unknown.length > 0 && (
        <div className="unknown-params">
          <p className="unknown-title">Thuộc tính không hợp lệ</p>
          {unknown.map((k) => (
            <div key={k} className="unknown-row">
              <code>{k}</code>
              <code className="muted">{fmtScalar(params[k]).slice(0, 80)}</code>
              <IconButton icon="trash" title={`Xoá ${k}`} onClick={() => setParam(k, undefined)} />
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
