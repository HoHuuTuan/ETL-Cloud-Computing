import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import Icon from '../components/Icon'
import { Button, ConfirmModal, Notice, Segmented } from '../components/ui'
import { Field, Select } from '../components/inputs'
import DataTable from '../components/DataTable'
import { removeDataset, useFlow, usePipeline, useStore, useTables } from '../lib/store'
import { putBlob } from '../lib/filestore'
import { ENCODINGS, FORMATS, SEPARATORS } from '../lib/parse'
import { OLD_EXCEL } from '../lib/excel'
import { DB_ENGINES } from '../lib/connections'
import { cx, uid } from '../lib/util'

const ACCEPT = '.xlsx,.xlsm,.csv,.txt,.tsv,.json,.jsonl,.ndjson'
export const formatSize = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`)

export default function SourcePage() {
  const [flow] = useFlow()
  const navigate = useNavigate()
  const kind = flow.source.kind
  const { source, run } = usePipeline(flow)
  const [progress, setProgress] = useState(null) // null = chưa bấm Tiếp tục
  const [runError, setRunError] = useState(null)
  const ready = source.status === 'ready' || source.status === 'remote'
  const done = source.status === 'remote' || (run && !run.loading)

  // Thanh tiến trình chạy dần tới 90% trong lúc máy chủ làm sạch, xong thì lên 100% rồi sang bước xuất dữ liệu
  useEffect(() => {
    if (progress === null) return undefined
    if (done) {
      if (run?.error) { setRunError(run.error); setProgress(null); return undefined }
      if (progress < 100) { setProgress(100); return undefined }
      const t = setTimeout(() => navigate('/xuat'), 300)
      return () => clearTimeout(t)
    }
    const t = setTimeout(() => setProgress((p) => p + (90 - p) * 0.08), 120)
    return () => clearTimeout(t)
  }, [progress, done, run, navigate])

  return (
    <div className="page">
      {kind === 'file' && <FileSource />}
      {kind === 'database' && <DatabaseSource />}

      {runError && <Notice tone="error" title="Không xử lý được dữ liệu">{runError}</Notice>}
      {progress !== null && (
        <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress)}>
          <div className="progress-track"><div className="progress-fill" style={{ width: `${progress}%` }} /></div>
          <span className="progress-num">{Math.round(progress)}%</span>
        </div>
      )}

      <div className="page-foot">
        <span />
        <Button variant="primary" disabled={!ready || progress !== null} onClick={() => { setRunError(null); setProgress(0) }}>Tiếp tục <Icon name="chevron" size={15} /></Button>
      </div>
    </div>
  )
}

/* ---------------- tệp ---------------- */

function FileSource() {
  const { state, dispatch } = useStore()
  const [flow, update] = useFlow()
  const [mode, setMode] = useState('upload')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [url, setUrl] = useState('')
  const [drag, setDrag] = useState(false)
  const [removing, setRemoving] = useState(null)
  const inputRef = useRef()
  const selected = state.datasets.find((d) => d.id === flow.source.datasetId)
  const tables = useTables(state.datasets.map((d) => d.id))
  const current = selected && tables[selected.id]

  const addBlob = async (blob, name, origin) => {
    const ds = { id: uid('ds'), name, size: blob.size, origin, addedAt: new Date().toISOString(), options: { format: 'auto', encoding: 'auto', sep: 'auto', header: true, recordPath: '' } }
    await putBlob(ds.id, blob)
    dispatch({ type: 'dataset/add', dataset: ds })
    return ds
  }
  const addFiles = async (files) => {
    setError(null)
    const list = [...files].filter((f) => /\.(xlsx|xlsm|csv|txt|tsv|json|jsonl|ndjson)$/i.test(f.name))
    if ([...files].some((f) => /\.xls$/i.test(f.name))) setError(OLD_EXCEL)
    if (!list.length) {
      if (![...files].some((f) => /\.xls$/i.test(f.name))) setError('Chỉ nhận tệp .xlsx, .csv, .txt, .tsv, .json, .jsonl.')
      return
    }
    setBusy(true)
    try {
      let last
      for (const f of list) last = await addBlob(f, f.name, 'Tải lên')
      update((fl) => { fl.source.datasetId = last.id })
    } catch (e) { setError(`Không lưu được tệp: ${e.message}`) }
    setBusy(false)
  }
  const fetchUrl = async () => {
    setError(null)
    const u = url.trim().replace(/^["']|["']$/g, '')
    if (/^[a-zA-Z]:\\|^\\\\|^\//.test(u) || u.startsWith('file:')) {
      setError('Trình duyệt không đọc trực tiếp được đường dẫn trên ổ đĩa. Hãy dùng "Chọn tệp từ máy" hoặc một địa chỉ http(s).')
      return
    }
    if (!/^https?:\/\//i.test(u)) { setError('Đường dẫn cần bắt đầu bằng http:// hoặc https://'); return }
    setBusy(true)
    try {
      const res = await fetch(u)
      if (!res.ok) throw new Error(`Máy chủ trả về mã ${res.status}`)
      const blob = await res.blob()
      const name = decodeURIComponent(new URL(u).pathname.split('/').pop() || 'du_lieu.csv')
      const ds = await addBlob(blob, /\.[a-z]+$/i.test(name) ? name : `${name}.csv`, u)
      update((fl) => { fl.source.datasetId = ds.id })
      setUrl('')
    } catch (e) {
      setError(e instanceof TypeError ? 'Không tải được: địa chỉ không truy cập được hoặc máy chủ không cho phép đọc từ trình duyệt (CORS).' : `Không tải được: ${e.message}`)
    }
    setBusy(false)
  }
  const setOpt = (k, v) => dispatch({ type: 'dataset/update', dataset: { ...selected, options: { ...selected.options, [k]: v } } })

  return (
    <div className="source-layout">
      <section className="card">
        <div className="card-head">
          <h2>Nhập dữ liệu</h2>
          <Segmented value={mode} onChange={(v) => { setMode(v); setError(null) }}
            options={[{ value: 'upload', label: 'Chọn tệp từ máy' }, { value: 'url', label: 'Nhập đường dẫn' }]} />
        </div>
        <div className="card-body">
          {mode === 'upload' ? (
            <div className={cx('dropzone', drag && 'over')}
              onDragOver={(e) => { e.preventDefault(); setDrag(true) }} onDragLeave={() => setDrag(false)}
              onDrop={(e) => { e.preventDefault(); setDrag(false); addFiles(e.dataTransfer.files) }}
              onClick={() => inputRef.current?.click()} role="button" tabIndex={0}
              onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && inputRef.current?.click()}>
              <Icon name="upload" size={28} />
              <strong>{busy ? 'Đang đọc tệp…' : 'Kéo thả tệp vào đây hoặc bấm để chọn'}</strong>
              <span>Excel, CSV, JSON hoặc JSON Lines</span>
              <input ref={inputRef} type="file" accept={ACCEPT} multiple hidden onChange={(e) => { addFiles(e.target.files); e.target.value = '' }} />
            </div>
          ) : (
            <form className="url-form" onSubmit={(e) => { e.preventDefault(); fetchUrl() }}>
              <Field label="Đường dẫn tệp">
                <div className="input-row">
                  <input className="input" value={url} placeholder="https://example.com/du_lieu/don_hang.csv" onChange={(e) => setUrl(e.target.value)} />
                  <Button variant="primary" disabled={busy || !url.trim()} onClick={fetchUrl}>{busy ? 'Đang tải…' : 'Tải dữ liệu'}</Button>
                </div>
              </Field>
            </form>
          )}
          {error && <Notice tone="error" title={error} />}
        </div>

        <div className="card-head card-head-sub">
          <h2>Dữ liệu đã nhập</h2>
          <span className="muted">{state.datasets.length} tệp</span>
        </div>
        <ul className="dataset-list">
          {state.datasets.map((d) => {
            const t = tables[d.id]
            const active = d.id === flow.source.datasetId
            return (
              <li key={d.id} className={cx('dataset', active && 'active')}>
                <button type="button" className="dataset-main" onClick={() => update((f) => { f.source.datasetId = d.id })}>
                  <span className="radio" />
                  <Icon name="file" size={18} />
                  <span className="dataset-text">
                    <strong>{d.name}</strong>
                    <span>
                      {formatSize(d.size)}
                      {t?.status === 'ready' && ` · ${t.table.rows.length.toLocaleString('vi-VN')} dòng · ${t.table.columns.length} cột`}
                      {t?.status === 'error' && ' · lỗi đọc tệp'}
                      {d.origin !== 'Tải lên' && ' · từ đường dẫn'}
                    </span>
                  </span>
                </button>
                <button type="button" className="icon-btn" title="Xoá tệp" onClick={() => setRemoving(d)}><Icon name="trash" size={15} /></button>
              </li>
            )
          })}
          {state.datasets.length === 0 && <li className="dataset-empty">Chưa có tệp nào.</li>}
        </ul>
      </section>

      <section className="card card-grow">
        <div className="card-head">
          <h2>{selected ? selected.name : 'Xem trước'}</h2>
          {current?.status === 'ready' && <span className="muted">{current.format === 'excel' ? 'Excel' : current.format.toUpperCase()}{current.sep ? ` · phân tách "${current.sep === '\t' ? 'Tab' : current.sep}"` : ''}</span>}
        </div>
        {selected && (
          <div className="options-row">
            {current?.format === 'excel' ? (
              <Field label="Trang tính"><Select options={current.sheets.map((s) => [s, s])} value={current.sheet} onChange={(v) => setOpt('sheet', v)} /></Field>
            ) : !/\.xls[xm]?$/i.test(selected.name) && (
              <>
                <Field label="Định dạng"><Select options={FORMATS} value={selected.options.format} onChange={(v) => setOpt('format', v)} /></Field>
                <Field label="Bảng mã"><Select options={ENCODINGS} value={selected.options.encoding} onChange={(v) => setOpt('encoding', v)} /></Field>
              </>
            )}
            {current?.format === 'csv' && (
              <Field label="Ký tự phân tách"><Select options={SEPARATORS} value={selected.options.sep} onChange={(v) => setOpt('sep', v)} /></Field>
            )}
            {(current?.format === 'csv' || current?.format === 'excel') && (
              <Field label="Dòng tiêu đề">
                <Select options={[['yes', 'Dòng đầu là tên cột'], ['no', 'Không có tiêu đề']]} value={selected.options.header === false ? 'no' : 'yes'} onChange={(v) => setOpt('header', v === 'yes')} />
              </Field>
            )}
            {current?.format === 'json' && (
              <Field label="Đường dẫn bản ghi">
                <input className="input" value={selected.options.recordPath} placeholder="vd: data.items" onChange={(e) => setOpt('recordPath', e.target.value)} />
              </Field>
            )}
          </div>
        )}
        <div className="card-body card-body-flush">
          {!selected && <div className="placeholder"><Icon name="table" size={28} /><span>Chưa có dữ liệu</span></div>}
          {current?.status === 'loading' && <div className="placeholder"><span>Đang đọc dữ liệu…</span></div>}
          {current?.status === 'error' && <div className="pad"><Notice tone="error" title="Không đọc được tệp">{current.error}</Notice></div>}
          {current?.status === 'ready' && <DataTable table={current.table} visibleRows={5} />}
        </div>
      </section>

      {removing && (
        <ConfirmModal title={`Xoá ${removing.name}?`} danger confirmLabel="Xoá" onClose={() => setRemoving(null)}
          onConfirm={() => removeDataset(dispatch, removing.id)}>
          Tệp sẽ bị xoá khỏi trình duyệt. Các luồng đang dùng tệp này sẽ cần chọn lại nguồn.
        </ConfirmModal>
      )}
    </div>
  )
}

/* ---------------- cơ sở dữ liệu ---------------- */

export function DatabaseForm({ value, onChange, children }) {
  const set = (k, v) => onChange({ ...value, [k]: v })
  return (
    <div className="form-grid">
      <Field label="Hệ quản trị">
        <Select options={DB_ENGINES.map(([v, l]) => [v, l])} value={value.engine}
          onChange={(v) => onChange({ ...value, engine: v, port: DB_ENGINES.find((e) => e[0] === v)[2] })} />
      </Field>
      <Field label="Máy chủ"><input className="input" value={value.host} placeholder="localhost" onChange={(e) => set('host', e.target.value)} /></Field>
      <Field label="Cổng"><input className="input" value={value.port} inputMode="numeric" onChange={(e) => set('port', e.target.value.replace(/\D/g, ''))} /></Field>
      <Field label="Tên cơ sở dữ liệu"><input className="input" value={value.database} onChange={(e) => set('database', e.target.value)} /></Field>
      <Field label="Tài khoản"><input className="input" value={value.user} autoComplete="off" onChange={(e) => set('user', e.target.value)} /></Field>
      <Field label="Mật khẩu"><input className="input" type="password" value={value.password} autoComplete="new-password" onChange={(e) => set('password', e.target.value)} /></Field>
      <label className="check"><input type="checkbox" checked={value.ssl} onChange={(e) => set('ssl', e.target.checked)} /> Kết nối bảo mật (SSL)</label>
      {children}
    </div>
  )
}

function ConnectionResult({ onClose }) {
  return (
    <Notice tone="info" title="Chưa có máy chủ xử lý để kiểm tra kết nối"
      action={<button type="button" className="icon-btn" onClick={onClose}><Icon name="x" size={15} /></button>}>
      Thông tin kết nối đã được lưu cùng luồng. Mật khẩu không được lưu lại trên trình duyệt.
    </Notice>
  )
}

function DatabaseSource() {
  const [flow, update] = useFlow()
  const [tested, setTested] = useState(false)
  const db = flow.source.db
  const setDb = (v) => update((f) => { f.source.db = v })
  return (
    <div className="source-layout">
      <section className="card">
        <div className="card-head"><h2>Kết nối cơ sở dữ liệu</h2></div>
        <div className="card-body">
          <DatabaseForm value={db} onChange={setDb} />
          <div className="actions-row">
            <Button icon="link" onClick={() => setTested(true)}>Kiểm tra kết nối</Button>
          </div>
          {tested && <ConnectionResult onClose={() => setTested(false)} />}
        </div>
      </section>
      <section className="card card-grow">
        <div className="card-head">
          <h2>Dữ liệu cần lấy</h2>
          <Segmented value={db.mode} onChange={(v) => setDb({ ...db, mode: v })} options={[{ value: 'table', label: 'Chọn bảng' }, { value: 'query', label: 'Câu truy vấn' }]} />
        </div>
        <div className="card-body">
          {db.mode === 'table' ? (
            <Field label="Tên bảng"><input className="input" value={db.table} placeholder="public.orders" onChange={(e) => setDb({ ...db, table: e.target.value })} /></Field>
          ) : (
            <Field label="Câu truy vấn">
              <textarea className="input code-input" rows={9} value={db.query} spellCheck={false}
                placeholder={'SELECT order_id, customer_id, amount, status\nFROM orders\nWHERE created_at >= \'2026-01-01\''}
                onChange={(e) => setDb({ ...db, query: e.target.value })} />
            </Field>
          )}
        </div>
      </section>
    </div>
  )
}
