import { useState } from 'react'
import Icon from './Icon'
import { cx } from '../lib/util'

export function PaneSection({ title, actions, children, grow, className }) {
  return (
    <section className={cx('pane-section', grow && 'grow', className)}>
      <header className="pane-title">
        <span>{title}</span>
        {actions && <div className="pane-title-actions">{actions}</div>}
      </header>
      <div className="pane-content">{children}</div>
    </section>
  )
}

export function TreeNode({ icon, label, active, onClick, children, defaultOpen = true, badge, actions }) {
  const [open, setOpen] = useState(defaultOpen)
  const hasChildren = !!children && (!Array.isArray(children) || children.length > 0)
  return (
    <li className="tree-node">
      <div className={cx('tree-row', active && 'active')}>
        <button type="button" className="tree-toggle" onClick={() => setOpen((o) => !o)} tabIndex={hasChildren ? 0 : -1}
          style={{ visibility: hasChildren ? 'visible' : 'hidden' }} aria-label={open ? 'Thu gọn' : 'Mở rộng'}>
          <Icon name={open ? 'chevronDown' : 'chevron'} size={13} />
        </button>
        <button type="button" className="tree-label" onClick={onClick || (() => setOpen((o) => !o))}>
          {icon && <Icon name={icon} size={16} />}
          <span className="tree-text">{label}</span>
          {badge}
        </button>
        {actions && <div className="tree-actions">{actions}</div>}
      </div>
      {hasChildren && open && <ul className="tree">{children}</ul>}
    </li>
  )
}

export function Tree({ children }) {
  return <ul className="tree tree-root">{children}</ul>
}

export function Field({ label, children, error }) {
  return (
    <label className="form-row">
      <span className="form-label">{label}</span>
      {children}
      {error && <span className="form-error">{error}</span>}
    </label>
  )
}

export function PropRow({ label, children }) {
  return (
    <div className="prop-row">
      <span className="prop-key">{label}</span>
      <span className="prop-val">{children}</span>
    </div>
  )
}
