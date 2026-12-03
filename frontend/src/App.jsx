import { useEffect, useRef, useState } from 'react'
import { NavLink, Navigate, Route, Routes } from 'react-router-dom'
import Icon from './components/Icon'
import { ConfirmModal } from './components/ui'
import { newFlow, useFlow, usePipeline, useStore } from './lib/store'
import { clone, cx, uid } from './lib/util'
import SourcePage from './pages/SourcePage'
import TransformPage from './pages/TransformPage'
import OutputPage from './pages/OutputPage'

function FlowSwitcher() {
  const { state, dispatch } = useStore()
  const [flow, update] = useFlow()
  const [open, setOpen] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const ref = useRef()
  useEffect(() => {
    if (!open) return undefined
    const h = (e) => { if (!ref.current?.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', h)
    return () => document.removeEventListener('mousedown', h)
  }, [open])

  return (
    <div className="flow-switcher" ref={ref}>
      {renaming ? (
        <input className="flow-name-input" autoFocus defaultValue={flow.name}
          onBlur={(e) => { const v = e.target.value.trim(); if (v) update((f) => { f.name = v }); setRenaming(false) }}
          onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setRenaming(false) }} />
      ) : (
        <button type="button" className="flow-current" onClick={() => setOpen((o) => !o)}>
          <span className="flow-label">Luồng</span>
          <span className="flow-name">{flow.name}</span>
          <Icon name="chevronDown" size={14} />
        </button>
      )}
      {open && (
        <div className="flow-menu">
          <div className="flow-menu-list">
            {state.flows.map((f) => (
              <button key={f.id} type="button" className={cx('flow-item', f.id === flow.id && 'active')}
                onClick={() => { dispatch({ type: 'flow/select', id: f.id }); setOpen(false) }}>
                <span>{f.name}</span>
              </button>
            ))}
          </div>
          <div className="flow-menu-actions">
            <button type="button" onClick={() => { dispatch({ type: 'flow/add', flow: newFlow(`Luồng ${state.flows.length + 1}`) }); setOpen(false) }}><Icon name="plus" size={14} /> Tạo luồng mới</button>
            <button type="button" onClick={() => { const c = clone(flow); c.id = uid('f'); c.name = `${flow.name} (bản sao)`; dispatch({ type: 'flow/add', flow: c }); setOpen(false) }}><Icon name="copy" size={14} /> Nhân bản luồng này</button>
            <button type="button" onClick={() => { setRenaming(true); setOpen(false) }}><Icon name="rename" size={14} /> Đổi tên</button>
            <button type="button" className="danger" onClick={() => { setConfirm(true); setOpen(false) }}><Icon name="trash" size={14} /> Xoá luồng</button>
          </div>
        </div>
      )}
      {confirm && (
        <ConfirmModal title={`Xoá luồng "${flow.name}"?`} danger confirmLabel="Xoá" onClose={() => setConfirm(false)}
          onConfirm={() => dispatch({ type: 'flow/delete', id: flow.id })}>
          Các bước xử lý và cấu hình xuất của luồng này sẽ bị xoá. Tệp dữ liệu đã nhập vẫn được giữ.
        </ConfirmModal>
      )}
    </div>
  )
}

function Stepper() {
  const [flow] = useFlow()
  const { source, run } = usePipeline(flow)
  // Chỉ đánh dấu xong khi đã có dữ liệu thật
  const sourceDone = source.status === 'ready'
  const steps = [
    { to: '/', n: 1, title: 'Nguồn dữ liệu', done: sourceDone },
    { to: '/bien-doi', n: 2, title: 'Làm sạch', done: sourceDone && run?.output?.rows.length > 0, bad: !!run?.error },
    { to: '/xuat', n: 3, title: 'Xuất dữ liệu', done: false },
  ]
  return (
    <nav className="stepper">
      {steps.map((s, i) => (
        <div key={s.to} className="stepper-item">
          <NavLink to={s.to} end className={({ isActive }) => cx('step-link', isActive && 'active', s.done && 'done', s.bad && 'bad')}>
            <span className="step-num">{s.done ? <Icon name="check" size={14} strokeWidth={2.4} /> : s.n}</span>
            <span className="step-text"><strong>{s.title}</strong></span>
          </NavLink>
          {i < steps.length - 1 && <span className="step-line" />}
        </div>
      ))}
    </nav>
  )
}

export default function App() {
  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true"><i /><i /><i /></span>
          <span className="brand-name">ETL</span>
        </div>
        <FlowSwitcher />
      </header>
      <Stepper />
      <main className="main">
        <Routes>
          <Route path="/" element={<SourcePage />} />
          <Route path="/bien-doi" element={<TransformPage />} />
          <Route path="/xuat" element={<OutputPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
    </div>
  )
}
