import { Fragment, useMemo, useState } from 'react'
import Icon from '../components/Icon'
import { Badge, Button, CodeBlock, ConfirmModal, FileButton, IconButton, Modal, Notice, Segmented } from '../components/ui'
import { Field, PaneSection, Tree, TreeNode } from '../components/shell'
import { useJobs, useWorkspace } from '../lib/store'
import { decodeLog, parseRunLog } from '../lib/logparse'
import { repoTenants } from '../lib/repo'
import { tenantsToYaml, toYaml } from '../lib/yamlio'
import { loadEnvCmd, runCmd, showCmd, utf8Cmd } from '../lib/cli'
import { baseName, cx, downloadText, stableStringify, uid } from '../lib/util'

export default function OpsWorkspace() {
  const { state } = useWorkspace()
  const [jobs, updateJobs] = useJobs()
  const [tab, setTab] = useState('history')
  const [tenant, setTenant] = useState('')
  const [jobId, setJobId] = useState(jobs[0]?.id || null)

  const addJob = () => {
    const id = uid('job')
    updateJobs((js) => { js.push({ id, name: `Job ${js.length + 1}`, enabled: true, time: '02:00', frequency: 'daily', steps: [{ id: uid('s'), kind: 'run-all' }] }) })
    setJobId(id)
    setTab('jobs')
  }

  return (
    <div className="ws ws-ops">
      <aside className="side">
        <PaneSection title="Object Explorer" grow>
          <Tree>
            <TreeNode icon="users" label="Tenant" active={tab === 'history' && !tenant} onClick={() => { setTab('history'); setTenant('') }}>
              {state.tenants.map((t) => (
                <TreeNode key={t.id} icon="folder" label={t.id} defaultOpen={false} active={tab === 'history' && tenant === t.id}
                  onClick={() => { setTab('history'); setTenant(t.id) }}>
                  {t.pipelines.map((f) => <TreeNode key={f} icon="flow" label={baseName(f)} />)}
                </TreeNode>
              ))}
            </TreeNode>
            <TreeNode icon="cube" label="Khối phân tích">
              {state.model.cubes.map((c) => <TreeNode key={c.id} icon="cube" label={c.name} />)}
            </TreeNode>
            <TreeNode icon="clock" label="Lịch chạy" actions={<IconButton icon="plus" title="Thêm job" onClick={addJob} />}>
              {jobs.map((j) => (
                <TreeNode key={j.id} icon="calendar" label={j.name} active={tab === 'jobs' && jobId === j.id}
                  badge={!j.enabled ? <span className="tree-muted">tắt</span> : null}
                  onClick={() => { setTab('jobs'); setJobId(j.id) }} />
              ))}
            </TreeNode>
          </Tree>
        </PaneSection>
      </aside>

      <section className="workarea">
        <div className="doc-bar">
          <div className="doc-tabs" role="tablist">
            {[['history', 'Lịch sử chạy'], ['jobs', 'Lịch chạy'], ['deploy', 'Triển khai']].map(([id, label]) => (
              <button key={id} type="button" className={cx('doc-tab', tab === id && 'active')} onClick={() => setTab(id)}>{label}</button>
            ))}
          </div>
        </div>
        <div className="surface surface-doc">
          {tab === 'history' && <History tenant={tenant} setTenant={setTenant} />}
          {tab === 'jobs' && <Jobs jobId={jobId} setJobId={setJobId} onAdd={addJob} />}
          {tab === 'deploy' && <Deploy />}
        </div>
      </section>
    </div>
  )
}

/* ---------------- history ---------------- */

function History({ tenant, setTenant }) {
  const { state, dispatch } = useWorkspace()
  const [status, setStatus] = useState('')
  const [open, setOpen] = useState(null)
  const [pasting, setPasting] = useState(false)
  const [msg, setMsg] = useState(null)
  const [confirm, setConfirm] = useState(false)

  const importText = (text, name) => {
    const { runs } = parseRunLog(text)
    if (runs.length) dispatch({ type: 'runs/import', runs, batch: uid('b'), name })
    setMsg(runs.length ? { tone: 'ok', text: `Đã nhập ${runs.length} lượt chạy từ ${name}.` } : { tone: 'warning', text: `Không tìm thấy lượt chạy nào trong ${name}.` })
  }
  const runs = useMemo(() => state.runs.filter((r) => (!tenant || r.tenant === tenant) && (!status || r.status === status)), [state.runs, tenant, status])
  const ok = runs.filter((r) => r.status === 'ok').length
  const failed = runs.filter((r) => r.status === 'failed').length
  const tenants = [...new Set([...state.tenants.map((t) => t.id), ...state.runs.map((r) => r.tenant)])]

  return (
    <div className="doc">
      <div className="toolbar">
        <select className="input input-sm" value={tenant} onChange={(e) => setTenant(e.target.value)}>
          <option value="">Mọi tenant</option>
          {tenants.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
        <select className="input input-sm" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">Mọi trạng thái</option>
          <option value="ok">Thành công</option>
          <option value="failed">Thất bại</option>
        </select>
        <div className="summary">
          <span>{runs.length} lượt</span>
          <span className="text-ok">{ok} thành công</span>
          <span className="text-error">{failed} thất bại</span>
        </div>
        <span className="grow" />
        {state.runs.length > 0 && <Button size="sm" icon="trash" onClick={() => setConfirm(true)}>Xoá lịch sử</Button>}
        <Button size="sm" onClick={() => setPasting(true)}>Dán log</Button>
        <FileButton size="sm" variant="primary" accept=".log,.txt,text/plain" onFile={async (f) => importText(decodeLog(await f.arrayBuffer()), f.name)}>Nhập tệp log</FileButton>
      </div>
      {msg && <Notice tone={msg.tone} title={msg.text} action={<IconButton icon="x" title="Đóng" onClick={() => setMsg(null)} />} />}

      {state.runs.length === 0 ? (
        <div className="empty-block">
          <p>Chưa có lịch sử. Ghi log khi chạy rồi nhập tệp vào đây:</p>
          <CodeBlock label="PowerShell" code={'mkdir logs -Force\npython -m etl.cli run-all tenants.yaml *>> logs\\etl.log'} />
        </div>
      ) : (
        <table className="table table-hover">
          <thead>
            <tr><th style={{ width: 28 }} /><th>Thời điểm</th><th>Tenant</th><th>Gói</th><th>Trạng thái</th><th className="num">Dòng vào → ra</th><th className="num">Thời gian</th><th>Kết quả</th></tr>
          </thead>
          <tbody>
            {runs.map((r) => {
              const isOpen = open === r.id
              const first = r.steps[0]?.rows
              const last = r.steps[r.steps.length - 1]?.rows
              return (
                <Fragment key={r.id}>
                  <tr className={cx(isOpen && 'row-selected')} onClick={() => setOpen(isOpen ? null : r.id)}>
                    <td><Icon name={isOpen ? 'chevronDown' : 'chevron'} size={14} /></td>
                    <td className="nowrap">{r.start ? r.start.replace(',', '.').slice(0, 19) : '—'}</td>
                    <td>{r.tenant}</td>
                    <td>{r.pipeline ? baseName(r.pipeline) : '—'}</td>
                    <td>{r.status === 'ok' ? <Badge tone="ok">Thành công</Badge> : r.status === 'failed' ? <Badge tone="error">Thất bại</Badge> : <Badge>Không rõ</Badge>}</td>
                    <td className="num">{first !== undefined ? `${first} → ${last}` : '—'}</td>
                    <td className="num">{r.seconds != null ? `${Number(r.seconds).toFixed(2)} s` : '—'}</td>
                    <td className="truncate-cell" title={r.output || r.error || ''}>{r.status === 'failed' ? <span className="text-error">{r.error}</span> : <span className="mono">{r.output}</span>}</td>
                  </tr>
                  {isOpen && (
                    <tr className="row-detail"><td /><td colSpan={7}><RunDetail r={r} /></td></tr>
                  )}
                </Fragment>
              )
            })}
            {runs.length === 0 && <tr><td colSpan={8} className="center muted">Không có lượt nào khớp bộ lọc.</td></tr>}
          </tbody>
        </table>
      )}

      {pasting && <PasteModal onClose={() => setPasting(false)} onImport={(t) => { importText(t, 'nội dung dán'); setPasting(false) }} />}
      {confirm && (
        <ConfirmModal title="Xoá toàn bộ lịch sử?" danger confirmLabel="Xoá" onClose={() => setConfirm(false)} onConfirm={() => dispatch({ type: 'runs/clear' })}>
          Tệp log và dữ liệu trên MinIO không bị ảnh hưởng.
        </ConfirmModal>
      )}
    </div>
  )
}

function RunDetail({ r }) {
  const max = Math.max(1, ...r.steps.map((s) => s.rows))
  return (
    <div className="run-detail">
      {r.steps.length > 0 && (
        <div className="funnel">
          {r.steps.map((s, i) => (
            <div className="funnel-row" key={i}>
              <span className="funnel-name">{s.name}</span>
              <span className="funnel-bar"><span style={{ width: `${(s.rows / max) * 100}%` }} /></span>
              <span className="funnel-num">{s.rows}</span>
            </div>
          ))}
        </div>
      )}
      {r.output && <CodeBlock label="Xem kết quả" code={showCmd(r.output)} />}
      {r.trace?.length > 0 && <CodeBlock label="Traceback" code={r.trace.join('\n')} maxHeight="260px" />}
    </div>
  )
}

function PasteModal({ onClose, onImport }) {
  const [text, setText] = useState('')
  return (
    <Modal title="Dán nội dung log" onClose={onClose} width={720}
      footer={<><Button onClick={onClose}>Huỷ</Button><Button variant="primary" disabled={!text.trim()} onClick={() => onImport(text)}>Nhập</Button></>}>
      <textarea className="code-editor paste-area" value={text} autoFocus spellCheck={false} onChange={(e) => setText(e.target.value)} />
    </Modal>
  )
}

/* ---------------- jobs ---------------- */

const FREQ = { daily: { label: 'Hằng ngày', cron: '*', win: '/SC DAILY' }, weekdays: { label: 'Thứ Hai đến Thứ Sáu', cron: '1-5', win: '/SC WEEKLY /D MON,TUE,WED,THU,FRI' }, weekly: { label: 'Chủ nhật hằng tuần', cron: '0', win: '/SC WEEKLY /D SUN' } }

function stepCmd(s) {
  return s.kind === 'run-all' ? 'python -m etl.cli run-all tenants.yaml' : runCmd({ file: s.file, tenant: s.tenant })
}

function Jobs({ jobId, setJobId, onAdd }) {
  const { state } = useWorkspace()
  const [jobs, update] = useJobs()
  const [os, setOs] = useState('windows')
  const [dir, setDir] = useState('')
  const [confirm, setConfirm] = useState(false)
  const job = jobs.find((j) => j.id === jobId) || jobs[0]
  if (!job) return <div className="empty-block"><p>Chưa có job nào.</p><Button icon="plus" onClick={onAdd}>Thêm job</Button></div>
  const edit = (fn) => update((js) => fn(js.find((j) => j.id === job.id)))
  const [h, m] = job.time.split(':').map((x) => String(Number(x)))
  const base = dir || (os === 'windows' ? 'C:\\etl_platform' : '/duong/dan/etl_platform')

  const steps = job.steps.map(stepCmd)
  const linux = `${m} ${h} * * ${FREQ[job.frequency].cron} cd ${base} && . .venv/bin/activate && set -a && . ./.env && set +a && export PYTHONUTF8=1 && { ${steps.join('; ')}; } >> logs/etl.log 2>&1`
  const fileName = `${job.id.replace(/\W/g, '')}.ps1`
  const ps1 = [`Set-Location '${base}'`, '.venv\\Scripts\\Activate.ps1', loadEnvCmd('powershell'), utf8Cmd('powershell'), ...steps.map((s) => `${s} *>> logs\\etl.log`)].join('\n')
  const task = `schtasks /Create /TN "${job.name}" ${FREQ[job.frequency].win} /ST ${job.time} /TR "powershell -NoProfile -ExecutionPolicy Bypass -File ${base}\\${fileName}"`

  return (
    <div className="doc">
      <div className="doc-head">
        <Icon name="calendar" size={20} />
        <input className="title-input" value={job.name} onChange={(e) => edit((j) => { j.name = e.target.value })} aria-label="Tên job" />
        <span className="grow" />
        <label className="switch">
          <input type="checkbox" checked={job.enabled} onChange={(e) => edit((j) => { j.enabled = e.target.checked })} />
          <span>{job.enabled ? 'Đang bật' : 'Đang tắt'}</span>
        </label>
        <IconButton icon="trash" title="Xoá job" onClick={() => setConfirm(true)} />
      </div>
      <div className="doc-body">
        <div className="query-form">
          <Field label="Tần suất">
            <select className="input" value={job.frequency} onChange={(e) => edit((j) => { j.frequency = e.target.value })}>
              {Object.entries(FREQ).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            </select>
          </Field>
          <Field label="Giờ chạy"><input type="time" className="input" value={job.time} onChange={(e) => edit((j) => { j.time = e.target.value || '02:00' })} /></Field>
        </div>

        <h2 className="section-title">Các bước</h2>
        <ol className="job-steps">
          {job.steps.map((s, i) => (
            <li key={s.id} className="job-step">
              <span className="step-no">{i + 1}</span>
              <select className="input input-sm" value={s.kind} onChange={(e) => edit((j) => {
                j.steps[i] = e.target.value === 'run-all' ? { id: s.id, kind: 'run-all' } : { id: s.id, kind: 'run', tenant: state.tenants[0]?.id || '', file: state.pipelines[0]?.file || '' }
              })}>
                <option value="run-all">Chạy mọi tenant</option>
                <option value="run">Chạy một gói</option>
              </select>
              {s.kind === 'run' && (
                <>
                  <select className="input input-sm" value={s.tenant} onChange={(e) => edit((j) => { j.steps[i].tenant = e.target.value })}>
                    {state.tenants.map((t) => <option key={t.id} value={t.id}>{t.id}</option>)}
                  </select>
                  <select className="input input-sm" value={s.file} onChange={(e) => edit((j) => { j.steps[i].file = e.target.value })}>
                    {state.pipelines.map((p) => <option key={p.id} value={p.file}>{p.config?.name || baseName(p.file)}</option>)}
                  </select>
                </>
              )}
              <span className="grow" />
              <IconButton icon="up" title="Lên" disabled={i === 0} onClick={() => edit((j) => { [j.steps[i - 1], j.steps[i]] = [j.steps[i], j.steps[i - 1]] })} />
              <IconButton icon="down" title="Xuống" disabled={i === job.steps.length - 1} onClick={() => edit((j) => { [j.steps[i + 1], j.steps[i]] = [j.steps[i], j.steps[i + 1]] })} />
              <IconButton icon="trash" title="Xoá bước" disabled={job.steps.length === 1} onClick={() => edit((j) => { j.steps.splice(i, 1) })} />
            </li>
          ))}
        </ol>
        <Button icon="plus" onClick={() => edit((j) => { j.steps.push({ id: uid('s'), kind: 'run', tenant: state.tenants[0]?.id || '', file: state.pipelines[0]?.file || '' }) })}>Thêm bước</Button>

        <h2 className="section-title">Đăng ký lịch</h2>
        <div className="query-form">
          <Field label="Máy chủ"><Segmented value={os} onChange={setOs} options={[{ value: 'windows', label: 'Windows' }, { value: 'linux', label: 'Linux' }]} /></Field>
          <Field label="Thư mục dự án"><input className="input" value={dir} placeholder={base} onChange={(e) => setDir(e.target.value)} /></Field>
        </div>
        {!job.enabled && <Notice tone="info" title="Job đang tắt, chưa cần đăng ký lịch." />}
        {os === 'linux' ? (
          <CodeBlock label="crontab -e" code={linux} />
        ) : (
          <>
            <CodeBlock label={fileName} code={ps1} actions={<Button size="sm" icon="download" onClick={() => downloadText(fileName, ps1 + '\n')}>Lưu</Button>} />
            <CodeBlock label="Đăng ký với Task Scheduler" code={task} />
          </>
        )}
      </div>
      {confirm && (
        <ConfirmModal title={`Xoá job ${job.name}?`} danger confirmLabel="Xoá" onClose={() => setConfirm(false)}
          onConfirm={() => { update((js) => js.splice(js.findIndex((j) => j.id === job.id), 1)); setJobId(null) }}>
          Lịch đã đăng ký trên máy chủ cần được gỡ riêng.
        </ConfirmModal>
      )}
    </div>
  )
}

/* ---------------- deploy ---------------- */

function Deploy() {
  const { state, analysis } = useWorkspace()
  const tenantsChanged = stableStringify(state.tenants) !== stableStringify(repoTenants)
  const items = [
    ...state.pipelines.map((p) => {
      const a = analysis[p.id]
      return {
        path: p.file, status: a.isNew ? 'new' : a.modified ? 'changed' : 'same', errors: a.errors.length,
        save: () => downloadText(`${baseName(p.file)}.yaml`, toYaml(p.config)),
      }
    }),
    { path: 'tenants.yaml', status: tenantsChanged ? 'changed' : 'same', save: () => downloadText('tenants.yaml', tenantsToYaml(state.tenants)) },
    { path: '.env', status: 'local', save: () => downloadText('.env', state.env.map((e) => `${e.key}=${e.value}`).join('\n') + '\n') },
    { path: 'model/analysis_model.json', status: 'local', save: () => downloadText('analysis_model.json', JSON.stringify(state.model, null, 2) + '\n', 'application/json') },
  ]
  const pending = items.filter((i) => i.status === 'new' || i.status === 'changed')
  const label = { new: ['info', 'Mới'], changed: ['warning', 'Đã thay đổi'], same: ['neutral', 'Không đổi'], local: ['neutral', 'Chỉ trong giao diện'] }
  return (
    <div className="doc">
      <div className="toolbar">
        <div className="summary"><span>{pending.length} tệp cần cập nhật vào repo</span></div>
        <span className="grow" />
        <Button size="sm" variant="primary" icon="download" disabled={!pending.length}
          onClick={() => pending.forEach((it, i) => setTimeout(it.save, i * 300))}>Lưu các tệp đã thay đổi</Button>
      </div>
      <table className="table">
        <thead><tr><th>Tệp trong repo</th><th>Trạng thái</th><th>Kiểm tra</th><th /></tr></thead>
        <tbody>
          {items.map((it) => (
            <tr key={it.path}>
              <td className="mono">{it.path}</td>
              <td><Badge tone={label[it.status][0]}>{label[it.status][1]}</Badge></td>
              <td>{it.errors === undefined ? '—' : it.errors ? <span className="text-error">{it.errors} lỗi</span> : <span className="text-ok">Hợp lệ</span>}</td>
              <td className="right"><Button size="sm" icon="download" onClick={it.save}>Lưu</Button></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
