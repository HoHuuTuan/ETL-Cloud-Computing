import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import Icon from '../components/Icon'
import { Badge, Button, CodeBlock, Modal, Notice, Segmented } from '../components/ui'
import { Field, Select } from '../components/inputs'
import DataTable from '../components/DataTable'
import { DatabaseForm } from './SourcePage'
import { useFlow, usePipeline, useStore } from '../lib/store'
import { STAGES, cleaningSpec } from '../lib/autoclean'
import { TYPE_LABEL, toCsv, toJson } from '../lib/engine'
import { toXlsx } from '../lib/excel'
import { cx, downloadText, slugify } from '../lib/util'

const KINDS = [
  { id: 'file', icon: 'download', title: 'Tải tệp sạch', sub: 'Excel, CSV, JSON, JSON Lines' },
  { id: 'database', icon: 'database', title: 'Đẩy vào cơ sở dữ liệu', sub: 'PostgreSQL, MySQL, SQL Server' },
]
const SQL_TYPE = {
  postgresql: { int: 'BIGINT', float: 'DOUBLE PRECISION', string: 'TEXT', bool: 'BOOLEAN', datetime: 'TIMESTAMP', date: 'DATE' },
  mysql: { int: 'BIGINT', float: 'DOUBLE', string: 'TEXT', bool: 'TINYINT(1)', datetime: 'DATETIME', date: 'DATE' },
  sqlserver: { int: 'BIGINT', float: 'FLOAT', string: 'NVARCHAR(MAX)', bool: 'BIT', datetime: 'DATETIME2', date: 'DATE' },
}

export default function OutputPage() {
  const { state } = useStore()
  const [flow, update] = useFlow()
  const navigate = useNavigate()
  const { source, run } = usePipeline(flow)
  const [pushing, setPushing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState(null)
  const out = flow.output
  const result = run?.output || null
  const cleanError = run?.error || null
  const kind = out.kind

  const fileName = (out.file.name || slugify(flow.name) || 'du_lieu_sach').replace(/\.(xlsx|csv|json|jsonl)$/i, '')
  const ext = out.file.format
  const download = async () => {
    setSaveError(null)
    if (ext === 'xlsx') {
      setSaving(true)
      try {
        const blob = await toXlsx(result)
        downloadText(`${fileName}.xlsx`, blob, blob.type)
      } catch (e) { setSaveError(e.message) }
      setSaving(false)
      return
    }
    const text = out.file.format === 'csv' ? toCsv(result, { sep: out.file.sep, bom: out.file.bom })
      : toJson(result, out.file.format === 'jsonl')
    downloadText(`${fileName}.${ext}`, text, out.file.format === 'csv' ? 'text/csv;charset=utf-8' : 'application/json')
  }

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Xuất dữ liệu</h1>
        </div>
      </div>

      <div className="choice-row">
        {KINDS.map((k) => (
          <button key={k.id} type="button" className={cx('choice', kind === k.id && 'active')} onClick={() => update((f) => { f.output.kind = k.id })}>
            <span className="choice-icon"><Icon name={k.icon} size={22} /></span>
            <span className="choice-text"><strong>{k.title}</strong><span>{k.sub}</span></span>
            <span className="choice-radio" />
          </button>
        ))}
      </div>

      <div className="output-layout">
        <section className="card">
          {kind === 'file' && (
            <>
              <div className="card-head"><h2>Tệp kết quả</h2></div>
              <div className="card-body">
                <div className="form-grid">
                  <Field label="Định dạng">
                    <Select options={[['xlsx', 'Excel (.xlsx)'], ['csv', 'CSV'], ['json', 'JSON'], ['jsonl', 'JSON Lines']]} value={out.file.format} onChange={(v) => { setSaveError(null); update((f) => { f.output.file.format = v }) }} />
                  </Field>
                  <Field label="Tên tệp">
                    <div className="input-affix">
                      <input className="input" value={out.file.name} placeholder={slugify(flow.name) || 'du_lieu_sach'} onChange={(e) => update((f) => { f.output.file.name = e.target.value })} />
                      <span className="affix">.{ext}</span>
                    </div>
                  </Field>
                  {out.file.format === 'csv' && (
                    <>
                      <Field label="Ký tự phân tách">
                        <Select options={[[',', 'Dấu phẩy ( , )'], [';', 'Dấu chấm phẩy ( ; )'], ['\t', 'Tab']]} value={out.file.sep} onChange={(v) => update((f) => { f.output.file.sep = v })} />
                      </Field>
                      <label className="check check-field">
                        <input type="checkbox" checked={out.file.bom} onChange={(e) => update((f) => { f.output.file.bom = e.target.checked })} />
                        Hiển thị đúng tiếng Việt khi mở bằng Excel
                      </label>
                    </>
                  )}
                </div>
                <div className="actions-row">
                  <Button variant="primary" icon="download" disabled={!result || saving} onClick={download}>{saving ? 'Đang tạo tệp…' : `Tải ${fileName}.${ext}`}</Button>
                </div>
                {saveError && <Notice tone="error" title={saveError} />}
                {!result && source.status === 'remote' && <Notice tone="warning" title="Chưa kết nối được cơ sở dữ liệu nên chưa có dữ liệu để tải về" />}
              </div>
            </>
          )}
          {kind === 'database' && (
            <>
              <div className="card-head"><h2>Cơ sở dữ liệu đích</h2></div>
              <div className="card-body">
                <DatabaseForm value={out.db} onChange={(v) => update((f) => { f.output.db = v })}>
                  <Field label="Bảng đích"><input className="input" value={out.db.table} placeholder="public.don_hang_sach" onChange={(e) => update((f) => { f.output.db.table = e.target.value })} /></Field>
                  <Field label="Cách ghi">
                    <Select value={out.db.mode} onChange={(v) => update((f) => { f.output.db.mode = v })}
                      options={[['append', 'Thêm vào bảng'], ['replace', 'Ghi đè toàn bộ bảng'], ['create', 'Tạo bảng mới']]} />
                  </Field>
                </DatabaseForm>
                {result && (
                  <div className="schema-map">
                    <div className="sub-title">Cột sẽ ghi vào bảng</div>
                    <table className="simple-table">
                      <thead><tr><th>Cột</th><th>Kiểu dữ liệu</th><th>Kiểu trong {out.db.engine === 'mysql' ? 'MySQL' : out.db.engine === 'sqlserver' ? 'SQL Server' : 'PostgreSQL'}</th></tr></thead>
                      <tbody>{result.columns.map((c) => <tr key={c.name}><td>{c.name}</td><td>{TYPE_LABEL[c.type]}</td><td className="mono">{SQL_TYPE[out.db.engine][c.type]}</td></tr>)}</tbody>
                    </table>
                  </div>
                )}
                <div className="actions-row">
                  <Button variant="primary" icon="upload" disabled={!out.db.host || !out.db.database || !out.db.table} onClick={() => setPushing(true)}>Đẩy dữ liệu</Button>
                </div>
              </div>
            </>
          )}
        </section>

        <section className="card summary-card">
          <div className="card-head"><h2>Tóm tắt luồng</h2></div>
          <div className="card-body">
            <ol className="summary-flow">
              <li><Icon name="file" size={15} /><span>Nguồn: {sourceLabel(flow, state.datasets)}</span>{source.status === 'ready' && <b>{source.table.rows.length.toLocaleString('vi-VN')} dòng</b>}</li>
              {STAGES.map((def) => {
                const st = run?.stages.find((x) => x.key === def.key)
                const changed = st?.steps.length > 0
                return (
                  <li key={def.key} className={cx(st?.error && 'bad', run && !changed && !st?.error && 'off')}>
                    <Icon name={changed ? 'check' : def.icon} size={15} />
                    <span>{def.title}</span>
                    {st?.error && <Badge tone="error">Lỗi</Badge>}
                    {changed && <b>{st.rowsOut.toLocaleString('vi-VN')} dòng</b>}
                  </li>
                )
              })}
              <li className="dest"><Icon name={KINDS.find((k) => k.id === kind).icon} size={15} /><span>{destLabel(flow)}</span></li>
            </ol>
            {cleanError && (
              <Notice tone="error" title="Chưa làm sạch được dữ liệu" action={<Button size="sm" onClick={() => navigate('/bien-doi')}>Xem</Button>}>{cleanError}</Notice>
            )}
            {result && (
              <div className="result-stats">
                <div><strong>{result.rows.length.toLocaleString('vi-VN')}</strong><span>dòng</span></div>
                <div><strong>{result.columns.length}</strong><span>cột</span></div>
              </div>
            )}
          </div>
        </section>

        {result && (
          <section className="card span-all">
            <div className="card-head"><h2>Dữ liệu sạch</h2></div>
            <div className="card-body card-body-flush"><DataTable table={result} maxHeight="420px" /></div>
          </section>
        )}
      </div>

      <div className="page-foot">
        <Button onClick={() => navigate('/bien-doi')}><Icon name="chevronLeft" size={15} /> Làm sạch dữ liệu</Button>
        <span />
      </div>

      {pushing && <PushModal flow={flow} datasets={state.datasets} steps={run?.steps} rows={result?.rows.length} onClose={() => setPushing(false)} />}
    </div>
  )
}

function sourceLabel(flow, datasets) {
  const s = flow.source
  if (s.kind === 'file') return datasets.find((d) => d.id === s.datasetId)?.name || 'chưa chọn tệp'
  return `${s.db.database || 'CSDL'} · ${s.db.mode === 'table' ? s.db.table || 'bảng' : 'câu truy vấn'}`
}
function destLabel(flow) {
  const o = flow.output
  if (o.kind === 'file') return `Tệp ${(o.file.name || slugify(flow.name) || 'du_lieu_sach')}.${o.file.format}`
  return `Bảng ${o.db.table || '…'} (${o.db.database || 'CSDL'})`
}

/** Cấu hình công việc (không chứa mật khẩu) để máy chủ xử lý thực thi. */
export function jobSpec(flow, datasets, steps) {
  const strip = (o) => { const { password, ...rest } = o; return rest }
  const s = flow.source
  return {
    name: flow.name,
    source: s.kind === 'file' ? { type: 'file', file: datasets.find((d) => d.id === s.datasetId)?.name || null, options: datasets.find((d) => d.id === s.datasetId)?.options }
      : { type: 'database', ...strip(s.db) },
    transform: steps ? cleaningSpec(steps) : { mode: 'auto', prepare: null, steps: [] },
    destination: flow.output.kind === 'file' ? { type: 'file', ...flow.output.file }
      : { type: 'database', ...strip(flow.output.db) },
  }
}

function PushModal({ flow, datasets, steps, rows, onClose }) {
  const [view, setView] = useState('summary')
  const spec = JSON.stringify(jobSpec(flow, datasets, steps), null, 2)
  return (
    <Modal title="Đẩy dữ liệu" onClose={onClose} width={640} footer={
      <>
        <Button icon="download" onClick={() => downloadText(`${slugify(flow.name) || 'luong'}.job.json`, spec + '\n', 'application/json')}>Tải cấu hình</Button>
        <Button variant="primary" onClick={onClose}>Đóng</Button>
      </>
    }>
      <Notice tone="warning" title="Chưa kết nối máy chủ xử lý">
        Giao diện chưa được nối với hệ thống xử lý nên chưa thể ghi dữ liệu vào đích. Cấu hình bên dưới là công việc sẽ được gửi đi khi kết nối.
      </Notice>
      <Segmented value={view} onChange={setView} options={[{ value: 'summary', label: 'Tóm tắt' }, { value: 'json', label: 'Cấu hình' }]} />
      <div className="push-body">
        {view === 'summary' ? (
          <dl className="kv">
            <dt>Luồng</dt><dd>{flow.name}</dd>
            <dt>Làm sạch</dt><dd>Tự động{steps ? ` · ${steps.length} thao tác` : ' khi chạy'}</dd>
            <dt>Số dòng</dt><dd>{rows != null ? rows.toLocaleString('vi-VN') : 'xác định khi chạy'}</dd>
            <dt>Đích</dt><dd>{destLabel(flow)}</dd>
          </dl>
        ) : <CodeBlock label="job.json" code={spec} maxHeight="320px" />}
      </div>
    </Modal>
  )
}
