import { Fragment, useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import Icon from '../components/Icon'
import { Badge, Button, CodeBlock, ConfirmModal, IconButton, IssueList, Modal, Notice, Segmented } from '../components/ui'
import { Field, PaneSection, PropRow } from '../components/shell'
import StepForm from '../components/StepForm'
import CreatePipelineModal from '../components/CreatePipelineModal'
import { useWorkspace } from '../lib/store'
import { MODULES, errorLabel, getModule, rootStepOf, stepsOf } from '../lib/contract'
import { MODULE_ICON, moduleName } from '../lib/labels'
import { stepSummary } from '../lib/summary'
import { parseConfigText, toYaml } from '../lib/yamlio'
import { TENANT_RE, envRefs, maskUrl, outputUri } from '../lib/render'
import { SHELLS, activateVenv, loadEnvCmd, runAllCmd, runCmd, script, showCmd, utf8Cmd, validateCmd } from '../lib/cli'
import { isSecretKey } from '../lib/envcheck'
import { baseName, clone, cx, downloadText, todayIso } from '../lib/util'

const kindOfPath = (path) => (path === 'extract' || path.endsWith('/right') ? 'extractor' : path === 'load' ? 'loader' : 'transformer')

function getAt(cfg, path) {
  if (path === 'extract') return cfg.extract
  if (path === 'load') return cfg.load
  const m = path.match(/^transform\/(\d+)(\/params\/right)?$/)
  if (!m) return undefined
  const t = cfg.transform?.[Number(m[1])]
  return m[2] ? t?.params?.right : t
}
function setAt(cfg, path, step) {
  if (path === 'extract') cfg.extract = step
  else if (path === 'load') cfg.load = step
  else {
    const m = path.match(/^transform\/(\d+)(\/params\/right)?$/)
    const i = Number(m[1])
    if (m[2]) { cfg.transform[i].params = cfg.transform[i].params || {}; cfg.transform[i].params.right = step }
    else cfg.transform[i] = step
  }
}
const newStep = (kind, type) => (getModule(kind, type)?.needsParams ? { type, params: {} } : { type })

export default function EtlWorkspace() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { state, dispatch, analysis } = useWorkspace()
  const pipeline = state.pipelines.find((p) => p.id === id) || null
  const [view, setView] = useState(id ? 'data' : 'control')
  const [tenantId, setTenantId] = useState(state.tenants[0]?.id || '')
  const [sel, setSel] = useState(null)
  const [drag, setDrag] = useState(null)
  const [creating, setCreating] = useState(false)
  const [running, setRunning] = useState(false)
  const [addingTenant, setAddingTenant] = useState(false)

  const tenant = state.tenants.find((t) => t.id === tenantId) || state.tenants[0] || null
  useEffect(() => { if (id && !pipeline) navigate('/etl', { replace: true }) }, [id, pipeline, navigate])
  useEffect(() => { if (!id && view !== 'control') setView('control') }, [id, view])
  useEffect(() => { if (id) { setView((v) => (v === 'control' ? 'data' : v)); setSel(null) } }, [id])

  const openPackage = (p) => { navigate(`/etl/${p.id}`); setView((v) => (v === 'yaml' ? 'yaml' : 'data')); setSel(null) }
  const switchView = (v) => {
    if (v !== 'control' && !pipeline) {
      const first = state.pipelines[0]
      if (!first) return
      navigate(`/etl/${first.id}`)
    }
    setView(v)
    setSel(null)
  }

  const update = (mutate) => {
    const next = clone(pipeline.config || {})
    mutate(next)
    dispatch({ type: 'pipeline/update', id: pipeline.id, config: next })
  }
  const insertTransform = (type, index) => {
    const at = index ?? (sel?.startsWith('transform/') && !sel.endsWith('/right') ? Number(sel.split('/')[1]) + 1 : (pipeline.config.transform || []).length)
    update((c) => { c.transform = Array.isArray(c.transform) ? c.transform : []; c.transform.splice(at, 0, newStep('transformer', type)) })
    setSel(`transform/${at}`)
  }
  const replaceStep = (path, kind, type) => {
    update((c) => {
      const cur = getAt(c, path) || {}
      const m = getModule(kind, type)
      const keep = {}
      for (const [k, v] of Object.entries(cur.params || {})) if (m?.properties[k]) keep[k] = v
      setAt(c, path, Object.keys(keep).length || m?.needsParams ? { type, params: keep } : { type })
    })
    setSel(path)
  }
  const useTool = (kind, type, index) => {
    if (!pipeline) return
    if (kind === 'transformer') insertTransform(type, index)
    else replaceStep(kind === 'extractor' ? 'extract' : 'load', kind, type)
  }

  const a = pipeline ? analysis[pipeline.id] : null

  return (
    <div className="ws ws-etl">
      <aside className="side">
        <PaneSection title="Gói ETL" actions={<IconButton icon="plus" title="Tạo gói mới" onClick={() => setCreating(true)} />}>
          <ul className="list">
            {state.pipelines.map((p) => {
              const pa = analysis[p.id]
              return (
                <li key={p.id}>
                  <button type="button" className={cx('list-item', view !== 'control' && p.id === pipeline?.id && 'active')} onClick={() => openPackage(p)}>
                    <Icon name="flow" size={16} />
                    <span className="grow truncate">{p.config?.name || baseName(p.file)}</span>
                    {pa.errors.length > 0 ? <span className="dot dot-error" title="Có lỗi" /> : (pa.modified || pa.isNew) ? <span className="dot dot-info" title="Chưa lưu về repo" /> : null}
                  </button>
                </li>
              )
            })}
          </ul>
        </PaneSection>
        <PaneSection title="Hộp công cụ" grow>
          {view === 'control'
            ? <ControlToolbox tenant={tenant} setDrag={setDrag} />
            : <DataToolbox setDrag={setDrag} onUse={useTool} disabled={view !== 'data'} />}
        </PaneSection>
      </aside>

      <section className="workarea">
        <div className="doc-bar">
          <div className="doc-tabs" role="tablist">
            {[['control', 'Luồng điều khiển'], ['data', 'Luồng dữ liệu'], ['yaml', 'YAML']].map(([v, label]) => (
              <button key={v} type="button" role="tab" aria-selected={view === v} className={cx('doc-tab', view === v && 'active')} onClick={() => switchView(v)}>{label}</button>
            ))}
          </div>
          <div className="doc-actions">
            {view === 'control' ? (
              <>
                <span className="doc-context">Tenant</span>
                <select className="input input-sm" value={tenant?.id || ''} onChange={(e) => { setTenantId(e.target.value); setSel(null) }}>
                  {state.tenants.map((t) => <option key={t.id} value={t.id}>{t.id}</option>)}
                </select>
                <Button size="sm" icon="plus" onClick={() => setAddingTenant(true)}>Tenant</Button>
              </>
            ) : pipeline && (
              <>
                <span className="doc-file">{pipeline.file}</span>
                {a.errors.length ? <Badge tone="error">{a.errors.length} lỗi</Badge> : <Badge tone="ok">Hợp lệ</Badge>}
                <Button size="sm" icon="play" onClick={() => setRunning(true)}>Chạy</Button>
                <Button size="sm" variant="primary" icon="download" onClick={() => downloadText(`${baseName(pipeline.file)}.yaml`, toYaml(pipeline.config))}>Lưu YAML</Button>
              </>
            )}
          </div>
        </div>

        <div className="surface">
          {view === 'control' && <ControlFlow tenant={tenant} sel={sel} setSel={setSel} drag={drag} setDrag={setDrag} onOpen={openPackage} />}
          {view === 'data' && pipeline && (
            <DataFlow pipeline={pipeline} a={a} sel={sel} setSel={setSel} drag={drag} setDrag={setDrag} onDropTool={useTool} />
          )}
          {view === 'yaml' && pipeline && <YamlView p={pipeline} />}
        </div>

        {view !== 'control' && pipeline && <ConnectionBar pipeline={pipeline} />}
      </section>

      <aside className="side side-right">
        {view === 'control'
          ? <ControlProperties tenant={tenant} sel={sel} setSel={setSel} onOpen={openPackage} onDeleted={() => setTenantId('')} />
          : pipeline && (
            <DataProperties pipeline={pipeline} a={a} sel={view === 'data' ? sel : null} setSel={setSel} update={update}
              onDeleted={() => navigate('/etl')} />
          )}
      </aside>

      {creating && <CreatePipelineModal title="Tạo gói ETL" onClose={() => setCreating(false)} />}
      {running && pipeline && <RunModal p={pipeline} a={a} onClose={() => setRunning(false)} />}
      {addingTenant && <AddTenantModal onClose={() => setAddingTenant(false)} onAdded={(t) => setTenantId(t)} />}
    </div>
  )
}

/* ---------------- toolbox ---------------- */

function DataToolbox({ setDrag, onUse, disabled }) {
  const groups = [['extractor', 'Nguồn'], ['transformer', 'Biến đổi'], ['loader', 'Đích']]
  return (
    <div className={cx('toolbox', disabled && 'disabled')}>
      {groups.map(([kind, title]) => (
        <div key={kind} className="tool-group">
          <div className="tool-group-title">{title}</div>
          {MODULES[kind].map((m) => (
            <button key={m.name} type="button" className="tool" draggable={!disabled} title={m.title}
              onDragStart={(e) => { e.dataTransfer.setData('text/plain', m.name); e.dataTransfer.effectAllowed = 'copy'; setDrag({ kind: 'module', moduleKind: kind, name: m.name }) }}
              onDragEnd={() => setDrag(null)}
              onClick={() => !disabled && onUse(kind, m.name)}>
              <Icon name={MODULE_ICON[m.name] || 'box'} size={16} />
              <span>{moduleName(m.name)}</span>
            </button>
          ))}
        </div>
      ))}
    </div>
  )
}

function ControlToolbox({ tenant, setDrag }) {
  const { state, dispatch } = useWorkspace()
  return (
    <div className="toolbox">
      <div className="tool-group">
        <div className="tool-group-title">Tác vụ luồng dữ liệu</div>
        {state.pipelines.map((p) => {
          const on = tenant?.pipelines.includes(p.file)
          return (
            <button key={p.id} type="button" className={cx('tool', on && 'tool-on')} draggable={!!tenant && !on}
              onDragStart={(e) => { e.dataTransfer.setData('text/plain', p.file); setDrag({ kind: 'package', file: p.file }) }}
              onDragEnd={() => setDrag(null)}
              onClick={() => tenant && !on && dispatch({ type: 'tenant/toggle', id: tenant.id, file: p.file })}>
              <Icon name="flow" size={16} />
              <span className="grow truncate">{p.config?.name || baseName(p.file)}</span>
              {on && <Icon name="check" size={14} />}
            </button>
          )
        })}
      </div>
    </div>
  )
}

/* ---------------- control flow ---------------- */

function ControlFlow({ tenant, sel, setSel, drag, setDrag, onOpen }) {
  const { state, dispatch, analysis } = useWorkspace()
  const [over, setOver] = useState(false)
  const byFile = Object.fromEntries(state.pipelines.map((p) => [p.file, p]))
  const files = tenant?.pipelines || []
  const lastRun = (file) => state.runs.filter((r) => r.tenant === tenant?.id && r.pipeline === file)
    .sort((x, y) => String(y.start || '').localeCompare(String(x.start || '')))[0]

  const canDrop = drag?.kind === 'package' && tenant && !files.includes(drag.file)
  return (
    <div className={cx('canvas', over && canDrop && 'canvas-over')} onClick={() => setSel(null)}
      onDragOver={(e) => { if (canDrop) { e.preventDefault(); setOver(true) } }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); if (canDrop) dispatch({ type: 'tenant/toggle', id: tenant.id, file: drag.file }); setDrag(null) }}>
      {!tenant ? (
        <div className="canvas-empty">Chưa có tenant nào</div>
      ) : files.length === 0 ? (
        <div className="canvas-empty">Kéo một gói từ hộp công cụ vào đây</div>
      ) : (
        <div className="chain">
          <div className="terminal-node">Bắt đầu</div>
          <div className="connector" />
          {files.map((f, i) => {
            const p = byFile[f]
            const pa = p && analysis[p.id]
            const run = lastRun(f)
            return (
              <Fragment key={f}>
                <button type="button" className={cx('node node-task', sel === i && 'selected', (!p || pa?.errors.length) && 'node-error')}
                  onClick={(e) => { e.stopPropagation(); setSel(i) }} onDoubleClick={() => p && onOpen(p)}>
                  <span className="node-icon"><Icon name="flow" size={18} /></span>
                  <span className="node-body">
                    <span className="node-title">{p ? p.config?.name || baseName(f) : baseName(f)}</span>
                    <span className="node-sub">{p ? 'Tác vụ luồng dữ liệu' : 'Không tìm thấy gói'}</span>
                  </span>
                  {run && <span className={cx('run-dot', run.status === 'ok' ? 'ok' : 'error')} title={run.status === 'ok' ? 'Lần chạy gần nhất thành công' : 'Lần chạy gần nhất thất bại'} />}
                </button>
                <div className="connector" />
              </Fragment>
            )
          })}
          <div className="terminal-node">Kết thúc</div>
        </div>
      )}
    </div>
  )
}

function ControlProperties({ tenant, sel, setSel, onOpen, onDeleted }) {
  const { state, dispatch, analysis } = useWorkspace()
  const [confirm, setConfirm] = useState(false)
  const [date, setDate] = useState(todayIso())
  if (!tenant) return <PaneSection title="Thuộc tính"><p className="pane-empty">Chưa có tenant.</p></PaneSection>
  const file = sel !== null && sel !== undefined ? tenant.pipelines[sel] : null
  const p = file && state.pipelines.find((x) => x.file === file)

  if (file) {
    const uri = p ? outputUri(p.config, tenant.id, date) : null
    const n = tenant.pipelines.length
    return (
      <PaneSection title="Thuộc tính tác vụ">
        <div className="props">
          <PropRow label="Gói">{p ? p.config?.name || baseName(file) : baseName(file)}</PropRow>
          <PropRow label="Tệp"><span className="mono">{file}</span></PropRow>
          <PropRow label="Thứ tự">{sel + 1} / {n}</PropRow>
          <PropRow label="Trạng thái">{!p ? <Badge tone="error">Thiếu tệp</Badge> : analysis[p.id].errors.length ? <Badge tone="error">{analysis[p.id].errors.length} lỗi</Badge> : <Badge tone="ok">Hợp lệ</Badge>}</PropRow>
          <PropRow label="Ngày chạy"><input type="date" className="input input-sm" value={date} onChange={(e) => setDate(e.target.value)} /></PropRow>
          <PropRow label="Ghi ra"><span className="mono wrap">{uri || '—'}</span></PropRow>
        </div>
        <div className="prop-actions">
          {p && <Button icon="flow" onClick={() => onOpen(p)}>Mở luồng dữ liệu</Button>}
          <div className="btn-row">
            <Button icon="up" disabled={sel === 0} onClick={() => { dispatch({ type: 'tenant/move', id: tenant.id, index: sel, delta: -1 }); setSel(sel - 1) }}>Lên</Button>
            <Button icon="down" disabled={sel === n - 1} onClick={() => { dispatch({ type: 'tenant/move', id: tenant.id, index: sel, delta: 1 }); setSel(sel + 1) }}>Xuống</Button>
            <Button icon="x" onClick={() => { dispatch({ type: 'tenant/toggle', id: tenant.id, file }); setSel(null) }}>Gỡ</Button>
          </div>
        </div>
        <CodeBlock label="Lệnh chạy" code={runCmd({ file, tenant: tenant.id, date: date === todayIso() ? '' : date })} />
      </PaneSection>
    )
  }
  return (
    <PaneSection title="Thuộc tính tenant">
      <div className="props">
        <PropRow label="Mã tenant"><span className="mono">{tenant.id}</span></PropRow>
        <PropRow label="Số tác vụ">{tenant.pipelines.length}</PropRow>
      </div>
      <CodeBlock label="Chạy mọi tenant" code={runAllCmd({})} />
      <div className="prop-actions">
        <Button icon="download" onClick={() => downloadText('tenants.yaml', tenantsYaml(state.tenants))}>Lưu tenants.yaml</Button>
        <Button icon="trash" onClick={() => setConfirm(true)}>Xoá tenant</Button>
      </div>
      {confirm && (
        <ConfirmModal title={`Xoá tenant ${tenant.id}?`} danger confirmLabel="Xoá" onClose={() => setConfirm(false)}
          onConfirm={() => { dispatch({ type: 'tenant/delete', id: tenant.id }); onDeleted() }}>
          Tenant sẽ không còn trong tenants.yaml. Dữ liệu đã ghi trên MinIO vẫn được giữ nguyên.
        </ConfirmModal>
      )}
    </PaneSection>
  )
}
function tenantsYaml(tenants) {
  return ['tenants:', ...tenants.flatMap((t) => [`  ${t.id}:`, `    pipelines: [${t.pipelines.join(', ')}]`])].join('\n') + '\n'
}

function AddTenantModal({ onClose, onAdded }) {
  const { state, dispatch } = useWorkspace()
  const [v, setV] = useState('')
  const err = !v ? null : !TENANT_RE.test(v) ? 'Chỉ dùng chữ, số, dấu gạch dưới hoặc gạch ngang.' : state.tenants.some((t) => t.id === v) ? 'Tenant đã tồn tại.' : null
  const add = () => { if (!v || err) return; dispatch({ type: 'tenant/add', id: v }); onAdded(v); onClose() }
  return (
    <Modal title="Thêm tenant" onClose={onClose} width={420} footer={<><Button onClick={onClose}>Huỷ</Button><Button variant="primary" disabled={!v || !!err} onClick={add}>Thêm</Button></>}>
      <form onSubmit={(e) => { e.preventDefault(); add() }}>
        <Field label="Mã tenant" error={err}><input className="input" autoFocus value={v} onChange={(e) => setV(e.target.value.trim())} placeholder="initech" /></Field>
      </form>
    </Modal>
  )
}

/* ---------------- data flow ---------------- */

function DataFlow({ pipeline, a, sel, setSel, drag, setDrag, onDropTool }) {
  const cfg = pipeline.config || {}
  const transforms = Array.isArray(cfg.transform) ? cfg.transform : []
  const errCount = useMemo(() => {
    const m = {}
    for (const e of a.errors) {
      const nested = e.path.match(/^(transform\/\d+\/params\/right)/)
      const r = nested ? nested[1] : rootStepOf(e.path)
      if (r) m[r] = (m[r] || 0) + 1
    }
    return m
  }, [a.errors])

  const node = (path, step, kind) => (
    <FlowNode key={path} path={path} step={step} kind={kind} selected={sel === path} errors={errCount[path]}
      onSelect={() => setSel(path)} drag={drag} onDrop={(type) => { onDropTool(kind, type); setDrag(null) }} />
  )
  const gap = (index) => (
    <DropGap key={`g${index}`} active={drag?.kind === 'module' && drag.moduleKind === 'transformer'}
      onDrop={() => { onDropTool('transformer', drag.name, index); setDrag(null) }} />
  )

  return (
    <div className="canvas" onClick={() => setSel(null)}>
      <div className={cx('chain', transforms.some((t) => t?.type === 'join') && 'has-side')}>
        {node('extract', cfg.extract, 'extractor')}
        {gap(0)}
        {transforms.map((t, i) => (
          <Fragment key={i}>
            <div className="chain-row">
              {node(`transform/${i}`, t, 'transformer')}
              {t?.type === 'join' && (
                <div className="side-input">
                  <div className="side-connector" />
                  {node(`transform/${i}/params/right`, t.params?.right, 'extractor')}
                </div>
              )}
            </div>
            {gap(i + 1)}
          </Fragment>
        ))}
        {node('load', cfg.load, 'loader')}
      </div>
    </div>
  )
}

function FlowNode({ path, step, kind, selected, errors, onSelect, drag, onDrop }) {
  const [over, setOver] = useState(false)
  const accepts = drag?.kind === 'module' && drag.moduleKind === kind && kind !== 'transformer' && !path.endsWith('/right')
  const role = kind === 'extractor' ? 'source' : kind === 'loader' ? 'dest' : 'transform'
  return (
    <button type="button" className={cx('node', `node-${role}`, selected && 'selected', errors && 'node-error', over && accepts && 'node-over')}
      onClick={(e) => { e.stopPropagation(); onSelect() }}
      onDragOver={(e) => { if (accepts) { e.preventDefault(); setOver(true) } }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); e.stopPropagation(); setOver(false); if (accepts) onDrop(drag.name) }}>
      <span className="node-icon"><Icon name={MODULE_ICON[step?.type] || 'box'} size={18} /></span>
      <span className="node-body">
        <span className="node-title">{moduleName(step?.type)}</span>
        <span className="node-sub">{stepSummary(step)}</span>
      </span>
      {errors ? <span className="node-badge">{errors}</span> : null}
    </button>
  )
}

function DropGap({ active, onDrop }) {
  const [over, setOver] = useState(false)
  return (
    <div className={cx('connector', active && 'drop-ready', over && 'drop-over')}
      onDragOver={(e) => { if (active) { e.preventDefault(); setOver(true) } }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); e.stopPropagation(); setOver(false); if (active) onDrop() }}>
      {active && <span className="drop-hint">Thả vào đây</span>}
    </div>
  )
}

function DataProperties({ pipeline, a, sel, setSel, update, onDeleted }) {
  const { dispatch } = useWorkspace()
  const [confirm, setConfirm] = useState(false)
  const [dup, setDup] = useState(false)
  const cfg = pipeline.config || {}
  const transforms = Array.isArray(cfg.transform) ? cfg.transform : []

  if (sel) {
    const kind = kindOfPath(sel)
    const step = getAt(cfg, sel)
    const ti = sel.match(/^transform\/(\d+)$/) ? Number(sel.split('/')[1]) : null
    const move = (d) => {
      const j = ti + d
      update((c) => { [c.transform[ti], c.transform[j]] = [c.transform[j], c.transform[ti]] })
      setSel(`transform/${j}`)
    }
    return (
      <PaneSection title={`Thuộc tính · ${moduleName(step?.type)}`}>
        <StepForm key={`${sel}:${step?.type || ''}`} kind={kind} step={step || { type: '' }} basePath={sel}
          errors={a.errors}
          onChange={(s) => update((c) => setAt(c, sel, s))} />
        {ti !== null && (
          <div className="prop-actions btn-row">
            <Button icon="up" disabled={ti === 0} onClick={() => move(-1)}>Lên</Button>
            <Button icon="down" disabled={ti === transforms.length - 1} onClick={() => move(1)}>Xuống</Button>
            <Button icon="trash" onClick={() => { update((c) => { c.transform.splice(ti, 1) }); setSel(null) }}>Xoá bước</Button>
          </div>
        )}
      </PaneSection>
    )
  }

  const issues = [
    ...a.errors.map((e) => ({ level: 'error', path: errorLabel(e), message: e.message, raw: e.path })),
    ...a.warnings.filter((w) => w.level === 'warning').map((w) => ({ level: 'warning', path: w.path, message: w.message, raw: w.path })),
  ]
  return (
    <PaneSection title="Thuộc tính gói">
      <PackageFields pipeline={pipeline} update={update} />
      <div className="props">
        <PropRow label="Số bước">{transforms.length + 2}</PropRow>
        <PropRow label="So với repo">{a.isNew ? 'Gói mới' : a.modified ? 'Đã thay đổi' : 'Không đổi'}</PropRow>
      </div>
      <div className="prop-block">
        <div className="prop-block-title">Kiểm tra</div>
        <IssueList items={issues} empty="Không có lỗi." onSelect={(it) => {
          const nested = it.raw.match(/^(transform\/\d+\/params\/right)/)
          setSel(nested ? nested[1] : rootStepOf(it.raw))
        }} />
      </div>
      <div className="prop-actions btn-row">
        {a.modified && !a.isNew && <Button icon="refresh" onClick={() => dispatch({ type: 'pipeline/revert', id: pipeline.id })}>Hoàn tác</Button>}
        <Button icon="copy" onClick={() => setDup(true)}>Nhân bản</Button>
        <Button icon="trash" onClick={() => setConfirm(true)}>Xoá gói</Button>
      </div>
      {dup && <CreatePipelineModal initialConfig={cfg} initialName={`${cfg.name || baseName(pipeline.file)}_copy`} title="Nhân bản gói" onClose={() => setDup(false)} />}
      {confirm && (
        <ConfirmModal title={`Xoá gói ${baseName(pipeline.file)}?`} danger confirmLabel="Xoá" onClose={() => setConfirm(false)}
          onConfirm={() => { dispatch({ type: 'pipeline/delete', id: pipeline.id }); onDeleted() }}>
          Gói sẽ bị xoá khỏi workspace và gỡ khỏi mọi tenant.
        </ConfirmModal>
      )}
    </PaneSection>
  )
}

function PackageFields({ pipeline, update }) {
  const { state, dispatch } = useWorkspace()
  const [file, setFile] = useState(baseName(pipeline.file))
  useEffect(() => setFile(baseName(pipeline.file)), [pipeline.file])
  const full = `pipelines/${file}.yaml`
  const err = !/^[A-Za-z0-9_-]+$/.test(file) ? 'Chỉ dùng chữ, số, _ và -.' : full !== pipeline.file && state.pipelines.some((x) => x.file === full) ? 'Tên tệp đã được dùng.' : null
  return (
    <div className="form-stack prop-form">
      <Field label="Tên gói">
        <input className="input" value={pipeline.config?.name ?? ''} placeholder={baseName(pipeline.file)}
          onChange={(e) => update((c) => { if (e.target.value) c.name = e.target.value; else delete c.name })} />
      </Field>
      <Field label="Tên tệp" error={err}>
        <div className="input-affix">
          <input className={cx('input', err && 'invalid')} value={file} onChange={(e) => setFile(e.target.value)}
            onBlur={() => { if (err) setFile(baseName(pipeline.file)); else if (full !== pipeline.file) dispatch({ type: 'pipeline/rename', id: pipeline.id, file: full }) }} />
          <span className="affix">.yaml</span>
        </div>
      </Field>
    </div>
  )
}

/* ---------------- yaml ---------------- */

function YamlView({ p }) {
  const { dispatch } = useWorkspace()
  const current = toYaml(p.config || {})
  const [draft, setDraft] = useState(current)
  const [dirty, setDirty] = useState(false)
  const [error, setError] = useState(null)
  useEffect(() => { if (!dirty) setDraft(current) }, [current, dirty])
  const apply = () => {
    const { config, error: err } = parseConfigText(draft)
    if (err) return setError(err)
    setError(null); setDirty(false)
    dispatch({ type: 'pipeline/update', id: p.id, config })
  }
  return (
    <div className="yaml-view">
      {error && <Notice tone="error" title="YAML không hợp lệ">{error}</Notice>}
      <textarea className="code-editor" value={draft} spellCheck={false}
        onChange={(e) => { setDraft(e.target.value); setDirty(true) }}
        onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); apply() } }} />
      <div className="yaml-actions">
        <Button disabled={!dirty} onClick={() => { setDirty(false); setError(null); setDraft(current) }}>Bỏ thay đổi</Button>
        <Button variant="primary" disabled={!dirty} onClick={apply}>Áp dụng</Button>
      </div>
    </div>
  )
}

/* ---------------- connection managers ---------------- */

function connectionsOf(cfg) {
  const out = new Map()
  for (const { step } of stepsOf(cfg)) {
    const p = step?.params || {}
    if (step?.type === 'sql' && p.url) {
      const refs = envRefs(p.url).map((r) => r.name)
      out.set('sql:' + p.url, { icon: 'database', name: 'CSDL nguồn', detail: refs.length ? refs.join(', ') : maskUrl(p.url), vars: refs, raw: p.url })
    }
    if (step?.type === 'minio' || step?.type === 'parquet_minio') {
      const vars = p.endpoint ? envRefs([p.endpoint, p.access_key, p.secret_key].filter(Boolean)).map((r) => r.name)
        : ['MINIO_ENDPOINT', 'MINIO_ACCESS_KEY', 'MINIO_SECRET_KEY', 'MINIO_SECURE']
      out.set('minio:' + (p.endpoint || ''), { icon: 'server', name: 'MinIO', detail: p.endpoint || 'MINIO_ENDPOINT', vars })
    }
    if ((step?.type === 'csv' || step?.type === 'json') && p.path) {
      out.set('file:' + p.path, { icon: 'file', name: p.path.split('/').pop(), detail: p.path, vars: [] })
    }
  }
  return [...out.values()]
}

function ConnectionBar({ pipeline }) {
  const [open, setOpen] = useState(null)
  const conns = connectionsOf(pipeline.config)
  return (
    <div className="conn-bar">
      <span className="conn-title">Kết nối</span>
      <div className="conn-list">
        {conns.map((c, i) => (
          <button key={i} type="button" className="conn" onClick={() => setOpen(c)}>
            <Icon name={c.icon} size={15} />
            <span className="conn-name">{c.name}</span>
            <span className="conn-detail">{c.detail}</span>
          </button>
        ))}
        {conns.length === 0 && <span className="muted">Không có</span>}
      </div>
      <Button size="sm" icon="key" onClick={() => setOpen('env')}>Biến môi trường</Button>
      {open && <EnvModal conn={open === 'env' ? null : open} onClose={() => setOpen(null)} />}
    </div>
  )
}

function EnvModal({ conn, onClose }) {
  const { state, dispatch, envIssues } = useWorkspace()
  const [env, setEnv] = useState(() => state.env.map((e) => ({ ...e })))
  const [shown, setShown] = useState({})
  const keys = conn ? conn.vars : env.map((e) => e.key)
  const rows = keys.map((k) => ({ k, i: env.findIndex((e) => e.key === k) }))
  const save = () => { dispatch({ type: 'env/set', env: env.filter((e) => e.key) }); onClose() }
  const dotenv = env.filter((e) => e.key).map((e) => `${e.key}=${e.value}`).join('\n') + '\n'
  return (
    <Modal title={conn ? `Kết nối · ${conn.name}` : 'Biến môi trường'} onClose={onClose} width={620} footer={
      <>
        {!conn && <Button icon="download" onClick={() => downloadText('.env', dotenv)}>Lưu .env</Button>}
        <span className="grow" />
        <Button onClick={onClose}>Huỷ</Button>
        <Button variant="primary" onClick={save}>Lưu</Button>
      </>
    }>
      {conn && !conn.vars.length && <PropRow label="Đường dẫn"><span className="mono">{conn.detail}</span></PropRow>}
      {envIssues.filter((x) => keys.includes(x.key)).map((x) => <Notice key={x.message} tone="warning">{x.message}</Notice>)}
      {rows.length > 0 && (
        <table className="table env-edit">
          <tbody>
            {rows.map(({ k, i }) => {
              const secret = isSecretKey(k)
              return (
                <tr key={k + i}>
                  <td className="mono">{k}</td>
                  <td>
                    <div className="secret-input">
                      <input className="input" type={secret && !shown[k] ? 'password' : 'text'} value={i >= 0 ? env[i].value : ''} autoComplete="off" spellCheck={false}
                        onChange={(e) => setEnv(i >= 0 ? env.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)) : [...env, { key: k, value: e.target.value }])} />
                      {secret && <IconButton icon={shown[k] ? 'eyeOff' : 'eye'} title={shown[k] ? 'Ẩn' : 'Hiện'} onClick={() => setShown({ ...shown, [k]: !shown[k] })} />}
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
      {!conn && <Button size="sm" icon="plus" onClick={() => setEnv([...env, { key: `BIEN_MOI_${env.length + 1}`, value: '' }])}>Thêm biến</Button>}
    </Modal>
  )
}

/* ---------------- run ---------------- */

function RunModal({ p, a, onClose }) {
  const { state, dispatch } = useWorkspace()
  const shell = state.prefs.shell || 'powershell'
  const users = state.tenants.filter((t) => t.pipelines.includes(p.file)).map((t) => t.id)
  const [tenant, setTenant] = useState(users[0] || state.tenants[0]?.id || '')
  const [date, setDate] = useState(todayIso())
  const ok = TENANT_RE.test(tenant)
  const uri = ok ? outputUri(p.config, tenant, date) : null
  const cmd = script([
    activateVenv(shell), loadEnvCmd(shell), utf8Cmd(shell), '',
    validateCmd(p.file),
    runCmd({ file: p.file, tenant, date }),
    uri && showCmd(uri),
  ])
  return (
    <Modal title={`Chạy ${p.config?.name || baseName(p.file)}`} onClose={onClose} width={760} footer={<Button onClick={onClose}>Đóng</Button>}>
      {(a.modified || a.isNew) && (
        <Notice tone="warning" title="Lưu YAML trước khi chạy"
          action={<Button size="sm" icon="download" onClick={() => downloadText(`${baseName(p.file)}.yaml`, toYaml(p.config))}>Lưu YAML</Button>}>
          CLI đọc tệp {p.file} trên đĩa.
        </Notice>
      )}
      {a.errors.length > 0 && <Notice tone="error" title={`Gói còn ${a.errors.length} lỗi`} />}
      <div className="run-form">
        <Field label="Tenant" error={!ok ? 'Mã tenant không hợp lệ.' : null}>
          <select className="input" value={tenant} onChange={(e) => setTenant(e.target.value)}>
            {state.tenants.map((t) => <option key={t.id} value={t.id}>{t.id}</option>)}
          </select>
        </Field>
        <Field label="Ngày chạy"><input type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        <Field label="Shell">
          <Segmented value={shell} onChange={(v) => dispatch({ type: 'prefs/set', prefs: { shell: v } })}
            options={Object.entries(SHELLS).map(([value, label]) => ({ value, label }))} />
        </Field>
      </div>
      {uri && <PropRow label="Ghi ra"><span className="mono">{uri}</span></PropRow>}
      <CodeBlock label="Câu lệnh" code={cmd} />
    </Modal>
  )
}
