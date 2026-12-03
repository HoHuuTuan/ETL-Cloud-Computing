import { cx } from '../lib/util'

export function Select({ options, value, onChange, className }) {
  return (
    <select className={cx('input', className)} value={value} onChange={(e) => onChange(e.target.value)}>
      {options.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
    </select>
  )
}

export function Field({ label, children, error, hint }) {
  return (
    <div className="field">
      <span className="field-label">{label}</span>
      {children}
      {error && <span className="field-error">{error}</span>}
      {hint && !error && <span className="field-hint">{hint}</span>}
    </div>
  )
}

