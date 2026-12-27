import { useNavigate } from 'react-router-dom'
import Icon from '../components/Icon'
import { Button, Notice } from '../components/ui'
import DataTable from '../components/DataTable'
import FlowControls from '../components/FlowControls'
import TransformEditor from '../components/TransformEditor'
import WorkflowHeader from '../components/WorkflowHeader'
import { useFlow, usePipeline, useStore } from '../lib/store'

const CLEAN_STEPS = [
  ['normalize_values', 'Chuẩn hoá giá trị'],
  ['rename_columns', 'Đổi tên cột'],
  ['drop_duplicates', 'Loại dòng trùng lặp'],
  ['cast_types', 'Ép kiểu dữ liệu'],
  ['handle_nulls', 'Xử lý ô trống'],
  ['filter_rows', 'Lọc dòng'],
  ['join', 'Ghép bảng'],
  ['aggregate', 'Nhóm và tổng hợp'],
]

export default function TransformPage() {
  const { state } = useStore()
  const [flow, update] = useFlow()
  const navigate = useNavigate()
  const { source, run } = usePipeline(flow)
  const result = run?.output || null

  return (
    <div className="page">
      <WorkflowHeader active={2} title="Làm sạch dữ liệu" description="Xem các bước tự động, thêm thao tác theo nhu cầu và kiểm tra kết quả trước khi xuất. Số thực được làm tròn tối đa 3 chữ số thập phân." actions={<FlowControls />} />
      <div className="output-layout clean-page-layout">
        <section className="card summary-card">
          <div className="card-head"><h2>Các bước làm sạch</h2></div>
          <div className="card-body">
            <ol className="summary-flow">
              {CLEAN_STEPS.map(([type, title]) => {
                const done = !!run?.steps.some((step) => step.type === type)
                return <li key={type} className={done ? 'done' : undefined} title={done ? 'Đã chạy' : 'Chưa chạy'}>{done ? <Icon name="check" size={16} /> : <i />}<span>{title}</span></li>
              })}
            </ol>
            {run?.error && <Notice tone="error" title="Chưa làm sạch được dữ liệu">{run.error}</Notice>}
            {!result && !run?.error && <Notice tone="info" title={source.status === 'remote' ? 'Nguồn cơ sở dữ liệu chưa được nạp' : 'Chọn tệp ở trang Nguồn dữ liệu để bắt đầu làm sạch.'} />}
          </div>
        </section>

        <TransformEditor flow={flow} update={update} datasets={state.datasets} columns={result?.columns || source.table?.columns || []} />

        {result && <section className="card span-all"><div className="card-head"><h2>Dữ liệu sau khi làm sạch</h2></div><div className="card-body card-body-flush"><DataTable table={result} maxHeight="420px" /></div></section>}
      </div>
      <div className="page-foot">
        <Button onClick={() => navigate('/nguon')}><Icon name="chevronLeft" size={15} /> Nguồn dữ liệu</Button>
        <Button variant="primary" disabled={!result} onClick={() => navigate('/xuat')}>Xuất dữ liệu <Icon name="chevron" size={15} /></Button>
      </div>
    </div>
  )
}
