import Icon from './Icon'
import { Link } from 'react-router-dom'

const STEPS = ['Nguồn dữ liệu', 'Làm sạch', 'Xuất dữ liệu']
const STEP_PATHS = ['/nguon', '/lam-sach', '/xuat']

export default function WorkflowHeader({ active, title, description, actions }) {
  return (
    <header className="workflow-header">
      <div className="workflow-heading">
        <span className="eyebrow"><Icon name="sparkle" size={14} /> ETL WORKSPACE</span>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      <div className="workflow-side">
        {actions && <div className="workflow-actions">{actions}</div>}
        <nav className="workflow-steps" aria-label="Các bước xử lý dữ liệu">
          {STEPS.map((label, index) => {
            const number = index + 1
            const state = number === active ? 'active' : number < active ? 'complete' : ''
            return (
              <Link className={`workflow-step ${state}`} key={label} to={STEP_PATHS[index]} aria-current={number === active ? 'step' : undefined} aria-label={`Mở trang ${label}`}>
                <span className="workflow-step-number">
                  {number < active ? <Icon name="check" size={14} strokeWidth={2.2} /> : `0${number}`}
                </span>
                <span className="workflow-step-label">{label}</span>
                {number < STEPS.length && <span className="workflow-step-line" />}
              </Link>
            )
          })}
        </nav>
      </div>
    </header>
  )
}
