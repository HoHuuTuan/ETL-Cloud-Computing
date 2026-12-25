import { useEffect, useState } from 'react'
import { Navigate, Outlet, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import SourcePage from './pages/SourcePage'
import OutputPage from './pages/OutputPage'
import LoginPage from './pages/LoginPage'
import RegisterPage from './pages/RegisterPage'
import { fetchMe, logout } from './lib/auth'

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
function RequireAuth() {
  const location = useLocation()
  const navigate = useNavigate()
  const { user, error } = useMe()
  if (user === undefined) return <Checking />
  if (error) return <Checking error={error} />
  if (!user) return <Navigate to="/dang-nhap" replace state={{ from: location.pathname }} />
  return (
    <>
      <div className="userbar">
        <span className="userbar-name">{user.full_name || user.email}</span>
        <button type="button" className="btn btn-sm" onClick={async () => { await logout(); navigate('/dang-nhap', { replace: true }) }}>
          Đăng xuất
        </button>
      </div>
      <Outlet />
    </>
  )
}

// Trang đăng nhập/đăng ký: backend báo đã đăng nhập rồi thì vào thẳng ứng dụng.
function GuestOnly() {
  const { user } = useMe()
  if (user === undefined) return <Checking />
  return user ? <Navigate to="/nguon" replace /> : <Outlet />
}

export default function App() {
  return (
    <div className="app">
      <main className="main">
        <Routes>
          <Route path="/" element={<Navigate to="/dang-nhap" replace />} />
          <Route element={<RequireAuth />}>
            <Route path="/nguon" element={<SourcePage />} />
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
