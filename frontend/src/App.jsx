import { useState } from 'react'
import { NavLink, Navigate, Route, Routes } from 'react-router-dom'
import Icon from './components/Icon'
import { Button, ConfirmModal, Modal } from './components/ui'
import { useWorkspace } from './lib/store'
import { downloadText, readFileText, todayIso } from './lib/util'
import EtlWorkspace from './pages/EtlWorkspace'
import ModelWorkspace from './pages/ModelWorkspace'
import OpsWorkspace from './pages/OpsWorkspace'

function TopBar() {
  const { state, dispatch, analysis } = useWorkspace()
  const [menu, setMenu] = useState(false)
  const [confirmReset, setConfirmReset] = useState(false)
  const [error, setError] = useState(null)
  const invalid = state.pipelines.filter((p) => analysis[p.id]?.errors.length).length
  const failed = state.runs.filter((r) => r.status === 'failed').length

  const tabs = [
    { to: '/etl', label: 'Thiết kế ETL', icon: 'flow', alert: invalid },
    { to: '/model', label: 'Mô hình dữ liệu', icon: 'cube' },
    { to: '/ops', label: 'Vận hành', icon: 'server', alert: failed },
  ]
  return (
    <header className="topbar">
      <div className="brand">
        <span className="brand-mark" aria-hidden="true"><i /><i /><i /></span>
        <span className="brand-name">ETL Studio</span>
      </div>
      <nav className="top-tabs">
        {tabs.map((t) => (
          <NavLink key={t.to} to={t.to} className={({ isActive }) => (isActive ? 'top-tab active' : 'top-tab')}>
            <Icon name={t.icon} size={16} />
            <span>{t.label}</span>
            {t.alert ? <span className="top-alert">{t.alert}</span> : null}
          </NavLink>
        ))}
      </nav>
      <div className="top-right">
        <div className="menu-wrap">
          <Button size="sm" icon="more" onClick={() => setMenu((m) => !m)}>Workspace</Button>
          {menu && (
            <div className="menu menu-right" onMouseLeave={() => setMenu(false)}>
              <button type="button" className="menu-item" onClick={() => { setMenu(false); downloadText(`etl-workspace-${todayIso()}.json`, JSON.stringify(state, null, 2), 'application/json') }}>
                <Icon name="download" size={15} /> Sao lưu workspace
              </button>
              <label className="menu-item">
                <Icon name="upload" size={15} /> Khôi phục từ bản sao lưu
                <input type="file" accept=".json" hidden onChange={async (e) => {
                  const f = e.target.files?.[0]
                  e.target.value = ''
                  setMenu(false)
                  if (!f) return
                  try {
                    const ws = JSON.parse(await readFileText(f))
                    if (!Array.isArray(ws.pipelines) || !Array.isArray(ws.tenants)) throw new Error('Tệp không phải bản sao lưu workspace.')
                    dispatch({ type: 'workspace/replace', workspace: ws })
                  } catch (err) { setError(err.message) }
                }} />
              </label>
              <button type="button" className="menu-item" onClick={() => { setMenu(false); setConfirmReset(true) }}>
                <Icon name="refresh" size={15} /> Nạp lại từ repo
              </button>
            </div>
          )}
        </div>
      </div>
      {confirmReset && (
        <ConfirmModal title="Nạp lại workspace từ repo?" danger confirmLabel="Nạp lại" onClose={() => setConfirmReset(false)}
          onConfirm={() => dispatch({ type: 'workspace/reset' })}>
          Mọi thay đổi chưa lưu về repo, mô hình dữ liệu, lịch chạy và lịch sử đã nhập sẽ được thay bằng nội dung trong repo.
        </ConfirmModal>
      )}
      {error && <Modal title="Không khôi phục được" onClose={() => setError(null)} width={420} footer={<Button onClick={() => setError(null)}>Đóng</Button>}><p>{error}</p></Modal>}
    </header>
  )
}

export default function App() {
  return (
    <div className="app">
      <TopBar />
      <main className="main">
        <Routes>
          <Route path="/" element={<Navigate to="/etl" replace />} />
          <Route path="/etl" element={<EtlWorkspace key="etl" />} />
          <Route path="/etl/:id" element={<EtlWorkspace key="etl" />} />
          <Route path="/model" element={<ModelWorkspace />} />
          <Route path="/ops" element={<OpsWorkspace />} />
          <Route path="*" element={<Navigate to="/etl" replace />} />
        </Routes>
      </main>
    </div>
  )
}
