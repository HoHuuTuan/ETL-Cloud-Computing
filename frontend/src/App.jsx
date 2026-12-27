import { useEffect, useState } from 'react'
import { Navigate, Outlet, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import SourcePage from './pages/SourcePage'
import TransformPage from './pages/TransformPage'
import OutputPage from './pages/OutputPage'
import LoginPage from './pages/LoginPage'
import RegisterPage from './pages/RegisterPage'
import { fetchMe, logout } from './lib/auth'
import Icon from './components/Icon'
import { StoreProvider } from './lib/store'

// Hỏi backend (GET /api/auth/me) xem đã đăng nhập chưa. undefined = đang hỏi, null = chưa đăng nhập.
function useMe() {
  const location = useLocation()
  const [state, setState] = useState({ user: undefined, error: '' })
  useEffect(() => {
    let alive = true
    fetchMe()
      .then((user) => alive && setState({ user, error: '' }))
      .catch((err) => alive && setState({ user: null, error: err.message }))
    return () => { alive = false }
  }, [location.pathname])
  return state
}

function Checking({ error }) {
  return <div className="auth-page"><p className="muted">{error || 'Đang kiểm tra đăng nhập…'}</p></div>
}

// Trang cần đăng nhập: backend báo chưa đăng nhập thì chuyển sang /dang-nhap, nhớ trang định mở để quay lại.
function RequireAuth({ onUserChange }) {
  const location = useLocation()
  const { user, error } = useMe()
  useEffect(() => { onUserChange(user || null) }, [user, onUserChange])
  if (user === undefined) return <Checking />
  if (error) return <Checking error={error} />
  if (!user) return <Navigate to="/dang-nhap" replace state={{ from: location.pathname }} />
  return (
    <StoreProvider key={user.id} accountId={user.id}>
      <Outlet />
    </StoreProvider>
  )
}

function AppTopbar({ user, onLogout }) {
  const navigate = useNavigate()
  async function signOut() {
    await logout()
    onLogout()
    navigate('/dang-nhap', { replace: true })
  }
  return (
    <header className="app-topbar">
      <div className="topbar-inner">
        <div className="app-brand">
          <span className="brand-mark"><Icon name="layers" size={20} strokeWidth={2} /></span>
          <span className="brand-copy"><strong>ETL Studio</strong><small>Không gian dữ liệu</small></span>
        </div>
        {user ? (
          <div className="topbar-account">
            <span className="user-avatar" aria-hidden="true">{(user.full_name || user.email || 'U').slice(0, 1).toUpperCase()}</span>
            <span className="topbar-user-name">{user.full_name || user.email}</span>
            <span className="topbar-divider" />
            <button type="button" className="topbar-logout" onClick={signOut}>Đăng xuất</button>
          </div>
        ) : (
          <div className="topbar-status"><span className="status-dot" /> Làm sạch dữ liệu thông minh</div>
        )}
      </div>
    </header>
  )
}

// Trang đăng nhập/đăng ký: backend báo đã đăng nhập rồi thì vào thẳng ứng dụng.
function GuestOnly() {
  const { user } = useMe()
  if (user === undefined) return <Checking />
  return user ? <Navigate to="/nguon" replace /> : <Outlet />
}

export default function App() {
  const [user, setUser] = useState(null)
  return (
    <div className="app">
      <AppTopbar user={user} onLogout={() => setUser(null)} />
      <main className="main">
        <Routes>
          <Route path="/" element={<Navigate to="/dang-nhap" replace />} />
          <Route element={<RequireAuth onUserChange={setUser} />}>
            <Route path="/nguon" element={<SourcePage />} />
            <Route path="/lam-sach" element={<TransformPage />} />
            <Route path="/xuat" element={<OutputPage />} />
          </Route>
          <Route element={<GuestOnly />}>
            <Route path="/dang-nhap" element={<LoginPage />} />
            <Route path="/dang-ky" element={<RegisterPage />} />
          </Route>
          <Route path="*" element={<Navigate to="/dang-nhap" replace />} />
        </Routes>
      </main>
    </div>
  )
}
