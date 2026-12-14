import { Navigate, Route, Routes } from 'react-router-dom'
import SourcePage from './pages/SourcePage'
import OutputPage from './pages/OutputPage'

export default function App() {
  return (
    <div className="app">
      <main className="main">
        <Routes>
          <Route path="/" element={<SourcePage />} />
          <Route path="/xuat" element={<OutputPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
    </div>
  )
}
