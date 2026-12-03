import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import Icon from '../components/Icon'
import { Button, Notice, Segmented } from '../components/ui'
import DataTable from '../components/DataTable'
import { useFlow, usePipeline } from '../lib/store'
import { STAGES } from '../lib/autoclean'
import { isNull } from '../lib/engine'
import { cx } from '../lib/util'

const fmt = (n) => (n ?? 0).toLocaleString('vi-VN')
const countNulls = (t) => t.rows.reduce((a, r) => a + t.columns.reduce((b, c) => b + (isNull(r[c.name]) ? 1 : 0), 0), 0)

export default function TransformPage() {
  const [flow] = useFlow()
  const navigate = useNavigate()
  const { source, run } = usePipeline(flow)
  const [sel, setSel] = useState(null)
  const [view, setView] = useState('clean')

  const stats = useMemo(() => {
    if (!run?.output) return null
    const before = source.table, after = run.output
    return {
      rowsBefore: before.rows.length, rowsAfter: after.rows.length,
      colsBefore: before.columns.length, colsAfter: after.columns.length,
      nullsBefore: countNulls(before), nullsAfter: countNulls(after),
      changes: run.stages.filter((s) => s.steps.length).length,
    }
  }, [run, source])

  const stage = sel ? run?.stages.find((s) => s.key === sel) : null
  const shown = view === 'raw' ? source.table : stage?.table || run?.output
  const highlight = view === 'raw' ? [] : stage ? stage.highlight : [...new Set(run?.stages.filter((s) => s.key !== 'rename').flatMap((s) => s.highlight || []) || [])]

  return (
    <div className="page page-wide">
      <div className="page-head">
        <div>
          <h1>Làm sạch dữ liệu</h1>
        </div>
      </div>

      {source.status === 'empty' && <Empty icon="file" text="Chưa có dữ liệu nguồn." action={<Button onClick={() => navigate('/')}>Chọn nguồn dữ liệu</Button>} />}
      {source.status === 'loading' && <Empty icon="table" text="Đang đọc dữ liệu…" />}
      {source.status === 'error' && <Notice tone="error" title="Không đọc được dữ liệu nguồn">{source.error}</Notice>}
      {source.status === 'remote' && (
        <section className="card">
          <div className="card-body">
            <Notice tone="warning" title="Chưa kết nối được cơ sở dữ liệu nên chưa có dữ liệu để làm sạch" />
            <ol className="stage-plain">
              {STAGES.map((s, i) => <li key={s.key}><Icon name={s.icon} size={15} /> {i + 1}. {s.title}</li>)}
            </ol>
          </div>
        </section>
      )}

      {run && (
        <>
          {run.error && <Notice tone="error" title="Không làm sạch được dữ liệu">{run.error}</Notice>}

          <div className="clean-layout">
            {stats && (
              <div className="clean-stats span-all">
                <Stat label="Số dòng" before={stats.rowsBefore} after={stats.rowsAfter} />
                <Stat label="Số cột" before={stats.colsBefore} after={stats.colsAfter} />
                <Stat label="Ô trống" before={stats.nullsBefore} after={stats.nullsAfter} />
                {stats.rowsAfter > 0
                  ? <div className="stat"><span>Kết quả</span><strong className="stat-ok"><Icon name="check" size={18} strokeWidth={2.4} /> Đã làm sạch</strong><em>{stats.changes ? `${stats.changes} hạng mục được xử lý` : 'Dữ liệu đã sạch sẵn'}</em></div>
                  : <div className="stat"><span>Kết quả</span><strong className="stat-warn"><Icon name="alert" size={18} /> Không có dữ liệu</strong><em>{stats.rowsBefore ? 'Mọi dòng đều trống hoặc không dùng được' : 'Tệp không có dòng dữ liệu nào'}</em></div>}
              </div>
            )}

            <aside className="card">
              <div className="card-head"><h2>Các bước đã thực hiện</h2></div>
              <ol className="stages">
                <li>
                  <button type="button" className={cx('stage', !sel && 'active')} onClick={() => { setSel(null); setView('clean') }}>
                    <span className="stage-icon done"><Icon name="table" size={15} /></span>
                    <span className="stage-text"><strong>Toàn bộ kết quả</strong><span>{run.output ? `${fmt(source.table.rows.length)} → ${fmt(run.output.rows.length)} dòng` : 'Chưa hoàn thành'}</span></span>
                  </button>
                </li>
                {STAGES.map((def, i) => {
                  const s = run.stages.find((x) => x.key === def.key)
                  const changed = s?.steps.length > 0
                  return (
                    <li key={def.key}>
                      <button type="button" disabled={!s?.table} className={cx('stage', sel === def.key && 'active', !changed && 'idle', s?.error && 'bad')}
                        onClick={() => { setSel(def.key); setView('clean') }}>
                        <span className={cx('stage-icon', changed && 'done', s?.error && 'bad')}>
                          <Icon name={s?.error ? 'error' : changed ? 'check' : def.icon} size={15} strokeWidth={changed ? 2.4 : undefined} />
                        </span>
                        <span className="stage-text">
                          <strong>{i + 1}. {def.title}</strong>
                          {s?.error ? <span className="err">{s.error}</span>
                            : !s ? <span>Chưa thực hiện</span>
                              : changed ? <Lines lines={s.lines} />
                                : <span>{s.lines[0] || 'Không phát hiện vấn đề'}</span>}
                        </span>
                        {changed && s.rowsOut !== s.rowsIn && <span className="stage-rows">−{fmt(s.rowsIn - s.rowsOut)}</span>}
                      </button>
                    </li>
                  )
                })}
              </ol>
            </aside>

            <section className="card card-grow">
              <div className="card-head">
                <h2>{view === 'raw' ? 'Dữ liệu gốc' : stage ? `Sau bước: ${stage.title}` : 'Dữ liệu sau khi làm sạch'}</h2>
                <Segmented size="sm" value={view} onChange={setView} options={[{ value: 'clean', label: 'Đã làm sạch' }, { value: 'raw', label: 'Dữ liệu gốc' }]} />
              </div>
              <div className="card-body card-body-flush">
                {shown && <DataTable key={`${view}-${sel}`} table={shown} highlight={highlight} maxHeight="calc(100vh - 400px)" />}
              </div>
            </section>
          </div>
        </>
      )}

      <div className="page-foot">
        <Button onClick={() => navigate('/')}><Icon name="chevronLeft" size={15} /> Nguồn dữ liệu</Button>
        <Button variant="primary" disabled={source.status !== 'remote' && !run?.output} onClick={() => navigate('/xuat')}>Tiếp tục: Xuất dữ liệu <Icon name="chevron" size={15} /></Button>
      </div>
    </div>
  )
}

function Stat({ label, before, after }) {
  const d = after - before
  return (
    <div className="stat">
      <span>{label}</span>
      <strong>{fmt(after)}</strong>
      <em>{d === 0 ? 'Không đổi' : `${fmt(before)} ban đầu · ${d > 0 ? '+' : '−'}${fmt(Math.abs(d))}`}</em>
    </div>
  )
}

function Lines({ lines }) {
  const [all, setAll] = useState(false)
  const show = all ? lines : lines.slice(0, 3)
  return (
    <span className="stage-lines">
      {show.map((l, i) => <span key={i}>{l}</span>)}
      {lines.length > 3 && (
        <span role="button" tabIndex={0} className="more" onClick={(e) => { e.stopPropagation(); setAll(!all) }}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.stopPropagation(); setAll(!all) } }}>
          {all ? 'Thu gọn' : `Xem thêm ${lines.length - 3}`}
        </span>
      )}
    </span>
  )
}

function Empty({ icon, text, action }) {
  return (
    <section className="card">
      <div className="placeholder">
        <Icon name={icon} size={28} />
        <span>{text}</span>
        {action}
      </div>
    </section>
  )
}
