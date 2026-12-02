import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import Icon from './Icon'
import { copyText, cx } from '../lib/util'

export function Button({ variant = 'default', size, icon, children, className, ...rest }) {
  return (
    <button type="button" className={cx('btn', `btn-${variant}`, size && `btn-${size}`, className)} {...rest}>
      {icon && <Icon name={icon} size={size === 'sm' ? 14 : 15} />}
      {children && <span>{children}</span>}
    </button>
  )
}

export function IconButton({ icon, title, className, ...rest }) {
  return (
    <button type="button" className={cx('icon-btn', className)} title={title} aria-label={title} {...rest}>
      <Icon name={icon} size={15} />
    </button>
  )
}

export function Badge({ tone = 'neutral', children, title }) {
  return <span className={`badge badge-${tone}`} title={title}>{children}</span>
}

export function StatusBadge({ errors = 0, warnings = 0 }) {
  if (errors) return <Badge tone="error">{errors} lỗi</Badge>
  if (warnings) return <Badge tone="warning">Hợp lệ · {warnings} cảnh báo</Badge>
  return <Badge tone="ok">Hợp lệ</Badge>
}

export function PageHeader({ title, subtitle, crumbs, actions, children }) {
  return (
    <header className="page-header">
      {crumbs && (
        <nav className="crumbs" aria-label="breadcrumb">
          {crumbs.map((c, i) => (
            <span key={i}>
              {c.to ? <Link to={c.to}>{c.label}</Link> : c.label}
              {i < crumbs.length - 1 && <Icon name="chevron" size={12} />}
            </span>
          ))}
        </nav>
      )}
      <div className="page-header-row">
        <div className="page-header-text">
          {typeof title === 'string' ? <h1>{title}</h1> : title}
          {subtitle && <p className="page-subtitle">{subtitle}</p>}
        </div>
        {actions && <div className="page-actions">{actions}</div>}
      </div>
      {children}
    </header>
  )
}

export function Panel({ title, description, actions, children, className, flush, id }) {
  return (
    <section className={cx('panel', flush && 'panel-flush', className)} id={id}>
      {(title || actions) && (
        <div className="panel-head">
          <div>
            {title && <h2>{title}</h2>}
            {description && <p className="panel-desc">{description}</p>}
          </div>
          {actions && <div className="panel-actions">{actions}</div>}
        </div>
      )}
      <div className="panel-body">{children}</div>
    </section>
  )
}

export function EmptyState({ title, children, action }) {
  return (
    <div className="empty">
      <p className="empty-title">{title}</p>
      {children && <div className="empty-text">{children}</div>}
      {action && <div className="empty-action">{action}</div>}
    </div>
  )
}

export function CopyButton({ text, label = 'Sao chép', size = 'sm' }) {
  const [done, setDone] = useState(false)
  const t = useRef()
  useEffect(() => () => clearTimeout(t.current), [])
  return (
    <Button size={size} icon={done ? 'check' : 'copy'} onClick={async () => {
      await copyText(text)
      setDone(true)
      clearTimeout(t.current)
      t.current = setTimeout(() => setDone(false), 1400)
    }}>{done ? 'Đã chép' : label}</Button>
  )
}

export function CodeBlock({ code, label, language, actions, maxHeight }) {
  return (
    <div className="code">
      <div className="code-head">
        <span className="code-label">{label || language}</span>
        <div className="code-actions">{actions}<CopyButton text={code} /></div>
      </div>
      <pre style={maxHeight ? { maxHeight } : undefined}><code>{code}</code></pre>
    </div>
  )
}

export function Tabs({ tabs, value, onChange }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((t) => (
        <button key={t.id} type="button" role="tab" aria-selected={value === t.id}
          className={cx('tab', value === t.id && 'tab-active')} onClick={() => onChange(t.id)}>
          {t.label}
          {t.count !== undefined && t.count !== null && <span className={cx('tab-count', t.tone && `tab-count-${t.tone}`)}>{t.count}</span>}
        </button>
      ))}
    </div>
  )
}

export function Modal({ title, onClose, children, footer, width = 520 }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return createPortal(
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" style={{ width }} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <h3>{title}</h3>
          <IconButton icon="x" title="Đóng" onClick={onClose} />
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  )
}

export function ConfirmModal({ title, children, confirmLabel = 'Xác nhận', danger, onConfirm, onClose }) {
  return (
    <Modal title={title} onClose={onClose} width={460} footer={
      <>
        <Button onClick={onClose}>Huỷ</Button>
        <Button variant={danger ? 'danger' : 'primary'} onClick={() => { onConfirm(); onClose() }}>{confirmLabel}</Button>
      </>
    }>
      <div className="confirm-text">{children}</div>
    </Modal>
  )
}

export function Notice({ tone = 'info', title, children, action }) {
  const icon = { info: 'info', warning: 'alert', error: 'error', ok: 'check' }[tone]
  return (
    <div className={`notice notice-${tone}`}>
      <Icon name={icon} size={16} className="notice-icon" />
      <div className="notice-body">
        {title && <strong>{title}</strong>}
        {children && <div>{children}</div>}
      </div>
      {action && <div className="notice-action">{action}</div>}
    </div>
  )
}

export function IssueList({ items, onSelect, empty = 'Không có vấn đề nào.' }) {
  if (!items.length) return <p className="muted small">{empty}</p>
  return (
    <ul className="issues">
      {items.map((it, i) => (
        <li key={i} className={`issue issue-${it.level}`}>
          <Icon name={it.level === 'error' ? 'error' : it.level === 'warning' ? 'alert' : 'info'} size={14} />
          <div className="issue-text">
            {it.path && (onSelect
              ? <button type="button" className="issue-path" onClick={() => onSelect(it)}>{it.path}</button>
              : <code className="issue-path">{it.path}</code>)}
            <span>{it.message}</span>
          </div>
        </li>
      ))}
    </ul>
  )
}

export function Segmented({ options, value, onChange, size }) {
  return (
    <div className={cx('segmented', size && `segmented-${size}`)}>
      {options.map((o) => (
        <button key={o.value} type="button" className={cx(value === o.value && 'active')} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function FileButton({ accept, onFile, children, icon = 'upload', variant = 'default', size }) {
  const ref = useRef()
  return (
    <>
      <Button variant={variant} size={size} icon={icon} onClick={() => ref.current?.click()}>{children}</Button>
      <input ref={ref} type="file" accept={accept} hidden onChange={(e) => {
        const f = e.target.files?.[0]
        if (f) onFile(f)
        e.target.value = ''
      }} />
    </>
  )
}

export function Stat({ label, value, sub, tone }) {
  return (
    <div className="stat">
      <div className="stat-label">{label}</div>
      <div className={cx('stat-value', tone && `text-${tone}`)}>{value}</div>
      {sub && <div className="stat-sub">{sub}</div>}
    </div>
  )
}

export function Mono({ children, className }) {
  return <code className={cx('mono-inline', className)}>{children}</code>
}
