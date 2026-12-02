import { useEffect, useMemo, useRef, useState } from 'react'
import Icon from '../components/Icon'
import { Badge, Button, CodeBlock, ConfirmModal, IconButton, Modal, Notice } from '../components/ui'
import { Field, PaneSection, PropRow, Tree, TreeNode } from '../components/shell'
import { useModel, useWorkspace } from '../lib/store'
import { AGGS, DATE_PARTS, TYPE_LABEL, compileExpr, cubeSql, datasetsOf, levelName, tablePath } from '../lib/model'
import { cx, downloadText, todayIso, uid } from '../lib/util'

const W = 240
const HEAD = 40
const ROW = 30

export default function ModelWorkspace() {
  const [model, update] = useModel()
  const [node, setNode] = useState({ kind: 'dsv' })
  const [dsvSel, setDsvSel] = useState(null)

  const addCube = () => {
    const id = uid('c')
    update((m) => { m.cubes.push({ id, name: `Khối ${m.cubes.length + 1}`, fact: m.tables.find((t) => t.role === 'fact')?.id || m.tables[0]?.id || '', measures: [], dimensions: [], calculations: [], kpis: [] }) })
    setNode({ kind: 'cube', id })
  }
  const addDim = () => {
    const id = uid('d')
    update((m) => {
      const t = m.tables.find((x) => x.role === 'dimension') || m.tables[0]
      m.dimensions.push({ id, name: `Chiều ${m.dimensions.length + 1}`, table: t?.id || '', key: t?.columns[0]?.name || '', attributes: [], hierarchies: [] })
    })
    setNode({ kind: 'dim', id })
  }

  const cube = node.kind === 'cube' && model.cubes.find((c) => c.id === node.id)
  const dim = node.kind === 'dim' && model.dimensions.find((d) => d.id === node.id)
  const isDsv = node.kind === 'dsv'

  return (
    <div className={cx('ws', isDsv ? 'ws-model-dsv' : 'ws-model')}>
      <aside className="side">
        <PaneSection title="Solution Explorer" grow>
          <Tree>
            <TreeNode icon="server" label="Nguồn dữ liệu" active={node.kind === 'source'} onClick={() => setNode({ kind: 'source' })} />
            <TreeNode icon="table" label="Data Source View" active={isDsv} onClick={() => setNode({ kind: 'dsv' })}>
              {model.tables.map((t) => (
                <TreeNode key={t.id} icon="table" label={t.name} active={isDsv && dsvSel?.table === t.id}
                  onClick={() => { setNode({ kind: 'dsv' }); setDsvSel({ table: t.id }) }} />
              ))}
            </TreeNode>
            <TreeNode icon="cube" label="Khối (Cube)" actions={<IconButton icon="plus" title="Thêm khối" onClick={addCube} />}>
              {model.cubes.map((c) => (
                <TreeNode key={c.id} icon="cube" label={c.name} active={node.id === c.id} onClick={() => setNode({ kind: 'cube', id: c.id })} />
              ))}
            </TreeNode>
            <TreeNode icon="hierarchy" label="Chiều (Dimension)" actions={<IconButton icon="plus" title="Thêm chiều" onClick={addDim} />}>
              {model.dimensions.map((d) => (
                <TreeNode key={d.id} icon="hierarchy" label={d.name} active={node.id === d.id} onClick={() => setNode({ kind: 'dim', id: d.id })} />
              ))}
            </TreeNode>
          </Tree>
        </PaneSection>
      </aside>

      <section className="workarea">
        {node.kind === 'source' && <DataSources />}
        {isDsv && <DsvDiagram sel={dsvSel} setSel={setDsvSel} />}
        {cube && <CubeDesigner cube={cube} onDeleted={() => setNode({ kind: 'dsv' })} />}
        {dim && <DimensionDesigner dim={dim} onDeleted={() => setNode({ kind: 'dsv' })} />}
        {(node.kind === 'cube' && !cube) || (node.kind === 'dim' && !dim) ? <div className="canvas-empty">Mục này đã bị xoá</div> : null}
      </section>

      {isDsv && (
        <aside className="side side-right">
          <DsvProperties sel={dsvSel} setSel={setDsvSel} />
        </aside>
      )}
    </div>
  )
}

/* ---------------- data sources ---------------- */

function DataSources() {
  const { state } = useWorkspace()
  const [model, update] = useModel()
  const ds = datasetsOf(state.pipelines, state.tenants.map((t) => t.id))
  const inModel = (d) => model.tables.some((t) => t.bucket === d.bucket && t.dataset === d.dataset && (t.prefix || '') === (d.prefix || ''))
  return (
    <div className="doc">
      <div className="doc-head"><h1>Nguồn dữ liệu</h1></div>
      <table className="table">
        <thead><tr><th>Dataset</th><th>Bucket</th><th>Gói tạo ra</th><th className="num">Số cột</th><th /></tr></thead>
        <tbody>
          {ds.map((d) => (
            <tr key={d.key}>
              <td><Icon name="table" size={15} /> {d.dataset}</td>
              <td className="mono">{d.bucket}{d.prefix ? `/${d.prefix}` : ''}</td>
              <td>{d.pipelineName}</td>
              <td className="num">{d.columns.length || '—'}</td>
              <td className="right">
                {inModel(d) ? <Badge tone="ok">Trong sơ đồ</Badge> : (
                  <Button size="sm" icon="plus" onClick={() => update((m) => { m.tables.push(tableFromDataset(d, m.tables.length)) })}>Thêm vào sơ đồ</Button>
                )}
              </td>
            </tr>
          ))}
          {ds.length === 0 && <tr><td colSpan={5} className="center muted">Chưa có gói nào ghi Parquet.</td></tr>}
        </tbody>
      </table>
    </div>
  )
}

const tableFromDataset = (d, n) => ({
  id: uid('t'), name: d.dataset, bucket: d.bucket, dataset: d.dataset, prefix: d.prefix, pipeline: d.pipeline,
  role: 'dimension', columns: d.columns.map((c) => ({ ...c })), x: 40 + (n % 3) * 320, y: 40 + Math.floor(n / 3) * 280,
})

/* ---------------- data source view ---------------- */

function DsvDiagram({ sel, setSel }) {
  const { state } = useWorkspace()
  const [model, update] = useModel()
  const [drag, setDrag] = useState(null)
  const [adding, setAdding] = useState(null)
  const dragRef = useRef(null)
  dragRef.current = drag

  useEffect(() => {
    if (!drag) return
    const move = (e) => setDrag((d) => d && { ...d, x: Math.max(0, d.ox + e.clientX - d.sx), y: Math.max(0, d.oy + e.clientY - d.sy) })
    const up = () => {
      const d = dragRef.current
      if (d && (d.x !== d.ox || d.y !== d.oy)) update((m) => { const t = m.tables.find((x) => x.id === d.id); if (t) { t.x = d.x; t.y = d.y } })
      setDrag(null)
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
    return () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drag?.id])

  const pos = (t) => (drag && drag.id === t.id ? { x: drag.x, y: drag.y } : { x: t.x, y: t.y })
  const T = (id) => model.tables.find((t) => t.id === id)
  const width = Math.max(900, ...model.tables.map((t) => pos(t).x + W + 80))
  const height = Math.max(560, ...model.tables.map((t) => pos(t).y + HEAD + t.columns.length * ROW + 80))
  const keys = new Set(model.relations.map((r) => `${r.to.table}:${r.to.column}`))
  const fks = new Set(model.relations.map((r) => `${r.from.table}:${r.from.column}`))

  const lines = model.relations.map((r) => {
    const A = T(r.from.table), B = T(r.to.table)
    if (!A || !B) return null
    const pa = pos(A), pb = pos(B)
    const ia = Math.max(0, A.columns.findIndex((c) => c.name === r.from.column))
    const ib = Math.max(0, B.columns.findIndex((c) => c.name === r.to.column))
    const ya = pa.y + HEAD + ia * ROW + ROW / 2
    const yb = pb.y + HEAD + ib * ROW + ROW / 2
    let xa, xb, ca, cb
    if (pa.x + W < pb.x) { xa = pa.x + W; xb = pb.x; ca = xa + 60; cb = xb - 60 }
    else if (pb.x + W < pa.x) { xa = pa.x; xb = pb.x + W; ca = xa - 60; cb = xb + 60 }
    else { xa = pa.x + W; xb = pb.x + W; ca = Math.max(xa, xb) + 70; cb = ca }
    return { r, d: `M ${xa} ${ya} C ${ca} ${ya}, ${cb} ${yb}, ${xb} ${yb}`, xb, yb }
  }).filter(Boolean)

  const available = datasetsOf(state.pipelines, state.tenants.map((t) => t.id))
    .filter((d) => !model.tables.some((t) => t.bucket === d.bucket && t.dataset === d.dataset))

  return (
    <div className="doc doc-canvas">
      <div className="doc-bar">
        <div className="doc-tabs"><span className="doc-tab active static">Data Source View</span></div>
        <div className="doc-actions">
          <Button size="sm" icon="plus" disabled={!available.length} onClick={() => setAdding('table')}>Thêm bảng</Button>
          <Button size="sm" icon="link" disabled={model.tables.length < 2} onClick={() => setAdding('rel')}>Thêm quan hệ</Button>
        </div>
      </div>
      <div className="canvas dsv-canvas" onMouseDown={(e) => { if (e.target === e.currentTarget) setSel(null) }}>
        <div className="dsv-stage" style={{ width, height }} onMouseDown={(e) => { if (e.target === e.currentTarget) setSel(null) }}>
          <svg className="dsv-lines" width={width} height={height}>
            <defs>
              <marker id="arrow-key" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
                <path d="M0 0 L10 5 L0 10 z" fill="currentColor" />
              </marker>
            </defs>
            {lines.map(({ r, d }) => (
              <g key={r.id} className={cx('rel', sel?.relation === r.id && 'selected')} onMouseDown={(e) => { e.stopPropagation(); setSel({ relation: r.id }) }}>
                <path d={d} className="rel-hit" />
                <path d={d} className="rel-line" markerEnd="url(#arrow-key)" />
              </g>
            ))}
          </svg>
          {model.tables.map((t) => {
            const p = pos(t)
            return (
              <div key={t.id} className={cx('er-table', t.role === 'fact' && 'er-fact', sel?.table === t.id && 'selected')}
                style={{ left: p.x, top: p.y, width: W }}
                onMouseDown={(e) => { e.stopPropagation(); setSel({ table: t.id }) }}>
                <div className="er-head" style={{ height: HEAD }}
                  onMouseDown={(e) => { e.stopPropagation(); setSel({ table: t.id }); setDrag({ id: t.id, sx: e.clientX, sy: e.clientY, ox: t.x, oy: t.y, x: t.x, y: t.y }) }}>
                  <Icon name="table" size={15} />
                  <span className="er-name">{t.name}</span>
                  <span className="er-role">{t.role === 'fact' ? 'Sự kiện' : 'Chiều'}</span>
                </div>
                {t.columns.map((c) => (
                  <div key={c.name} className="er-col" style={{ height: ROW }}>
                    <span className="er-key">
                      {keys.has(`${t.id}:${c.name}`) ? <Icon name="key2" size={13} /> : fks.has(`${t.id}:${c.name}`) ? <Icon name="link" size={13} /> : null}
                    </span>
                    <span className="er-col-name">{c.name}</span>
                    <span className="er-col-type">{TYPE_LABEL[c.type] || c.type}</span>
                  </div>
                ))}
                {t.columns.length === 0 && <div className="er-col er-empty" style={{ height: ROW }}>Chưa có cột</div>}
              </div>
            )
          })}
          {model.tables.length === 0 && <div className="canvas-empty">Thêm bảng từ nguồn dữ liệu</div>}
        </div>
      </div>
      {adding === 'table' && <AddTableModal available={available} onClose={() => setAdding(null)} onAdd={(d) => {
        update((m) => { m.tables.push(tableFromDataset(d, m.tables.length)) })
      }} />}
      {adding === 'rel' && <RelationModal onClose={() => setAdding(null)} onSave={(rel) => {
        const id = uid('rel')
        update((m) => { m.relations.push({ id, ...rel }) })
        setSel({ relation: id })
      }} />}
    </div>
  )
}

function AddTableModal({ available, onClose, onAdd }) {
  const [key, setKey] = useState(available[0]?.key || '')
  const d = available.find((x) => x.key === key)
  return (
    <Modal title="Thêm bảng vào sơ đồ" onClose={onClose} width={480} footer={<><Button onClick={onClose}>Huỷ</Button><Button variant="primary" disabled={!d} onClick={() => { onAdd(d); onClose() }}>Thêm</Button></>}>
      <Field label="Dataset">
        <select className="input" value={key} onChange={(e) => setKey(e.target.value)}>
          {available.map((x) => <option key={x.key} value={x.key}>{x.dataset} ({x.bucket})</option>)}
        </select>
      </Field>
      {d && <PropRow label="Cột">{d.columns.length ? d.columns.map((c) => c.name).join(', ') : 'Chưa xác định, thêm sau trong thuộc tính bảng'}</PropRow>}
    </Modal>
  )
}

function RelationModal({ onClose, onSave, initial }) {
  const [model] = useModel()
  const tables = model.tables
  const [v, setV] = useState(initial || {
    from: { table: tables.find((t) => t.role === 'fact')?.id || tables[0]?.id, column: '' },
    to: { table: tables.find((t) => t.role !== 'fact')?.id || tables[1]?.id, column: '' },
  })
  const cols = (id) => tables.find((t) => t.id === id)?.columns || []
  const fix = (side, patch) => setV((x) => {
    const n = { ...x, [side]: { ...x[side], ...patch } }
    if (patch.table) n[side].column = cols(patch.table)[0]?.name || ''
    return n
  })
  useEffect(() => {
    if (!v.from.column && cols(v.from.table)[0]) fix('from', { column: cols(v.from.table)[0].name })
    if (!v.to.column && cols(v.to.table)[0]) fix('to', { column: cols(v.to.table)[0].name })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const valid = v.from.table && v.to.table && v.from.column && v.to.column && v.from.table !== v.to.table
  const side = (s, label) => (
    <div className="rel-side">
      <div className="rel-side-title">{label}</div>
      <Field label="Bảng">
        <select className="input" value={v[s].table} onChange={(e) => fix(s, { table: e.target.value })}>
          {tables.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      </Field>
      <Field label="Cột">
        <select className="input" value={v[s].column} onChange={(e) => fix(s, { column: e.target.value })}>
          {cols(v[s].table).map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
        </select>
      </Field>
    </div>
  )
  return (
    <Modal title={initial ? 'Sửa quan hệ' : 'Thêm quan hệ'} onClose={onClose} width={620}
      footer={<><Button onClick={onClose}>Huỷ</Button><Button variant="primary" disabled={!valid} onClick={() => { onSave(v); onClose() }}>Lưu</Button></>}>
      <div className="rel-grid">
        {side('from', 'Khoá ngoại')}
        <Icon name="chevron" size={20} className="muted" />
        {side('to', 'Khoá chính')}
      </div>
    </Modal>
  )
}

function DsvProperties({ sel, setSel }) {
  const [model, update] = useModel()
  const [editing, setEditing] = useState(false)
  const [newCol, setNewCol] = useState('')
  if (sel?.relation) {
    const r = model.relations.find((x) => x.id === sel.relation)
    if (!r) return <PaneSection title="Thuộc tính"><p className="pane-empty">Chọn một bảng hoặc quan hệ.</p></PaneSection>
    const name = (id) => model.tables.find((t) => t.id === id)?.name || '?'
    return (
      <PaneSection title="Thuộc tính quan hệ">
        <div className="props">
          <PropRow label="Khoá ngoại">{name(r.from.table)}.{r.from.column}</PropRow>
          <PropRow label="Khoá chính">{name(r.to.table)}.{r.to.column}</PropRow>
        </div>
        <div className="prop-actions btn-row">
          <Button icon="rename" onClick={() => setEditing(true)}>Sửa</Button>
          <Button icon="trash" onClick={() => { update((m) => { m.relations = m.relations.filter((x) => x.id !== r.id) }); setSel(null) }}>Xoá</Button>
        </div>
        {editing && <RelationModal initial={{ from: r.from, to: r.to }} onClose={() => setEditing(false)}
          onSave={(v) => update((m) => { Object.assign(m.relations.find((x) => x.id === r.id), v) })} />}
      </PaneSection>
    )
  }
  const t = sel?.table && model.tables.find((x) => x.id === sel.table)
  if (!t) {
    return (
      <PaneSection title="Thuộc tính">
        <div className="props">
          <PropRow label="Số bảng">{model.tables.length}</PropRow>
          <PropRow label="Số quan hệ">{model.relations.length}</PropRow>
        </div>
      </PaneSection>
    )
  }
  const edit = (fn) => update((m) => fn(m.tables.find((x) => x.id === t.id), m))
  const addCol = () => {
    const n = newCol.trim()
    if (!n || t.columns.some((c) => c.name === n)) return
    edit((x) => x.columns.push({ name: n, type: 'auto' }))
    setNewCol('')
  }
  return (
    <PaneSection title="Thuộc tính bảng">
      <div className="props">
        <PropRow label="Bảng">{t.name}</PropRow>
        <PropRow label="Đường dẫn"><span className="mono wrap">{tablePath(t, '<tenant>', todayIso())}</span></PropRow>
      </div>
      <div className="form-stack prop-form">
        <Field label="Vai trò">
          <select className="input" value={t.role} onChange={(e) => edit((x) => { x.role = e.target.value })}>
            <option value="fact">Bảng sự kiện (Fact)</option>
            <option value="dimension">Bảng chiều (Dimension)</option>
          </select>
        </Field>
      </div>
      <div className="prop-block">
        <div className="prop-block-title">Cột</div>
        <div className="col-list">
          {t.columns.map((c, i) => (
            <div key={c.name} className="col-row">
              <span className="grow">{c.name}</span>
              <select className="input input-sm" value={c.type} onChange={(e) => edit((x) => { x.columns[i].type = e.target.value })}>
                {Object.entries(TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
              <IconButton icon="x" title="Xoá cột" onClick={() => edit((x, m) => {
                x.columns.splice(i, 1)
                m.relations = m.relations.filter((r) => !(r.from.table === x.id && r.from.column === c.name) && !(r.to.table === x.id && r.to.column === c.name))
              })} />
            </div>
          ))}
        </div>
        <form className="col-add" onSubmit={(e) => { e.preventDefault(); addCol() }}>
          <input className="input input-sm" value={newCol} placeholder="Tên cột mới" onChange={(e) => setNewCol(e.target.value)} />
          <Button size="sm" icon="plus" onClick={addCol}>Thêm</Button>
        </form>
      </div>
      <div className="prop-actions">
        <Button icon="trash" onClick={() => {
          update((m) => {
            m.tables = m.tables.filter((x) => x.id !== t.id)
            m.relations = m.relations.filter((r) => r.from.table !== t.id && r.to.table !== t.id)
          })
          setSel(null)
        }}>Gỡ khỏi sơ đồ</Button>
      </div>
    </PaneSection>
  )
}

/* ---------------- cube ---------------- */

function CubeDesigner({ cube, onDeleted }) {
  const [model, update] = useModel()
  const [tab, setTab] = useState('measures')
  const [confirm, setConfirm] = useState(false)
  const edit = (fn) => update((m) => fn(m.cubes.find((c) => c.id === cube.id), m))
  const fact = model.tables.find((t) => t.id === cube.fact)
  const factCols = fact?.columns || []

  return (
    <div className="doc">
      <div className="doc-head">
        <Icon name="cube" size={20} />
        <input className="title-input" value={cube.name} onChange={(e) => edit((c) => { c.name = e.target.value })} aria-label="Tên khối" />
        <span className="grow" />
        <label className="inline-field">
          <span>Bảng sự kiện</span>
          <select className="input input-sm" value={cube.fact} onChange={(e) => edit((c) => { c.fact = e.target.value })}>
            <option value="">Chọn…</option>
            {model.tables.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </label>
        <IconButton icon="trash" title="Xoá khối" onClick={() => setConfirm(true)} />
      </div>
      <div className="doc-tabs doc-tabs-inline">
        {[['measures', 'Chỉ số đo', cube.measures.length], ['dims', 'Chiều', cube.dimensions.length], ['calcs', 'Tính toán', cube.calculations.length], ['kpis', 'KPI', cube.kpis.length], ['query', 'Truy vấn']].map(([id, label, n]) => (
          <button key={id} type="button" className={cx('doc-tab', tab === id && 'active')} onClick={() => setTab(id)}>
            {label}{n !== undefined && <span className="tab-num">{n}</span>}
          </button>
        ))}
      </div>
      <div className="doc-body">
        {tab === 'measures' && (
          <EditTable
            columns={['Tên chỉ số', 'Cột nguồn', 'Phép tính']}
            rows={cube.measures}
            onAdd={() => edit((c) => { c.measures.push({ id: uid('m'), name: `Chỉ số ${c.measures.length + 1}`, column: factCols[0]?.name || '', agg: 'sum' }) })}
            addLabel="Thêm chỉ số"
            onRemove={(i) => edit((c) => { c.measures.splice(i, 1) })}
            render={(m, i) => [
              <input key="n" className="input" value={m.name} onChange={(e) => edit((c) => { c.measures[i].name = e.target.value })} />,
              <select key="c" className="input" value={m.column} onChange={(e) => edit((c) => { c.measures[i].column = e.target.value })}>
                {!factCols.some((x) => x.name === m.column) && <option value={m.column}>{m.column || 'Chọn…'}</option>}
                {factCols.map((x) => <option key={x.name} value={x.name}>{x.name}</option>)}
              </select>,
              <select key="a" className="input" value={m.agg} onChange={(e) => edit((c) => { c.measures[i].agg = e.target.value })}>
                {AGGS.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
              </select>,
            ]}
          />
        )}
        {tab === 'dims' && (
          <table className="table">
            <thead><tr><th style={{ width: 40 }} /><th>Chiều</th><th>Bảng</th><th>Liên kết với bảng sự kiện</th></tr></thead>
            <tbody>
              {model.dimensions.map((d) => {
                const on = cube.dimensions.includes(d.id)
                const dt = model.tables.find((t) => t.id === d.table)
                const linked = dt && (dt.id === cube.fact || model.relations.some((r) =>
                  (r.from.table === cube.fact && r.to.table === dt.id) || (r.to.table === cube.fact && r.from.table === dt.id)))
                return (
                  <tr key={d.id}>
                    <td><input type="checkbox" checked={on} onChange={() => edit((c) => { c.dimensions = on ? c.dimensions.filter((x) => x !== d.id) : [...c.dimensions, d.id] })} /></td>
                    <td>{d.name}</td>
                    <td>{dt?.name || '—'}</td>
                    <td>{linked ? <Badge tone="ok">Có quan hệ</Badge> : <Badge tone="warning">Chưa có quan hệ</Badge>}</td>
                  </tr>
                )
              })}
              {model.dimensions.length === 0 && <tr><td colSpan={4} className="center muted">Chưa có chiều nào.</td></tr>}
            </tbody>
          </table>
        )}
        {tab === 'calcs' && <Calculations cube={cube} edit={edit} />}
        {tab === 'kpis' && (
          <EditTable
            columns={['Tên KPI', 'Giá trị', 'Mục tiêu']}
            rows={cube.kpis}
            addLabel="Thêm KPI"
            onAdd={() => edit((c) => { c.kpis.push({ id: uid('kpi'), name: `KPI ${c.kpis.length + 1}`, value: c.measures[0]?.name || '', target: 0 }) })}
            onRemove={(i) => edit((c) => { c.kpis.splice(i, 1) })}
            render={(k, i) => [
              <input key="n" className="input" value={k.name} onChange={(e) => edit((c) => { c.kpis[i].name = e.target.value })} />,
              <select key="v" className="input" value={k.value} onChange={(e) => edit((c) => { c.kpis[i].value = e.target.value })}>
                <option value="">Chọn…</option>
                {[...cube.measures, ...cube.calculations].map((x) => <option key={x.id} value={x.name}>{x.name}</option>)}
              </select>,
              <input key="t" className="input num-input" type="number" value={k.target} onChange={(e) => edit((c) => { c.kpis[i].target = e.target.value === '' ? 0 : Number(e.target.value) })} />,
            ]}
          />
        )}
        {tab === 'query' && <CubeQuery cube={cube} />}
      </div>
      {confirm && (
        <ConfirmModal title={`Xoá khối ${cube.name}?`} danger confirmLabel="Xoá" onClose={() => setConfirm(false)}
          onConfirm={() => { update((m) => { m.cubes = m.cubes.filter((c) => c.id !== cube.id) }); onDeleted() }}>
          Định nghĩa chỉ số, tính toán và KPI của khối này sẽ bị xoá.
        </ConfirmModal>
      )}
    </div>
  )
}

function EditTable({ columns, rows, render, onAdd, onRemove, addLabel }) {
  return (
    <div>
      <table className="table edit-table">
        <thead><tr>{columns.map((c) => <th key={c}>{c}</th>)}<th style={{ width: 44 }} /></tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.id || i}>
              {render(r, i).map((cell, j) => <td key={j}>{cell}</td>)}
              <td><IconButton icon="trash" title="Xoá" onClick={() => onRemove(i)} /></td>
            </tr>
          ))}
          {rows.length === 0 && <tr><td colSpan={columns.length + 1} className="center muted">Chưa có mục nào.</td></tr>}
        </tbody>
      </table>
      <Button icon="plus" onClick={onAdd}>{addLabel}</Button>
    </div>
  )
}

function Calculations({ cube, edit }) {
  const names = cube.measures.map((m) => m.name)
  const status = useMemo(() => {
    const known = new Set(names)
    return cube.calculations.map((c) => {
      const r = compileExpr(c.expr, (n) => (known.has(n) ? '1' : null))
      known.add(c.name)
      return r.error || null
    })
  }, [cube.calculations, names])
  return (
    <div>
      <div className="chips-row">
        <span className="muted">Chèn chỉ số:</span>
        {names.map((n) => <span key={n} className="chip-static">[{n}]</span>)}
      </div>
      <EditTable
        columns={['Tên', 'Biểu thức', '']}
        rows={cube.calculations}
        addLabel="Thêm tính toán"
        onAdd={() => edit((c) => { c.calculations.push({ id: uid('calc'), name: `Tính toán ${c.calculations.length + 1}`, expr: names[0] ? `[${names[0]}]` : '' }) })}
        onRemove={(i) => edit((c) => { c.calculations.splice(i, 1) })}
        render={(c, i) => [
          <input key="n" className="input" value={c.name} onChange={(e) => edit((x) => { x.calculations[i].name = e.target.value })} />,
          <input key="e" className={cx('input mono', status[i] && 'invalid')} value={c.expr} spellCheck={false}
            onChange={(e) => edit((x) => { x.calculations[i].expr = e.target.value })} />,
          status[i] ? <span key="s" className="text-error">{status[i]}</span> : <Badge key="s" tone="ok">Hợp lệ</Badge>,
        ]}
      />
    </div>
  )
}

function CubeQuery({ cube }) {
  const { state } = useWorkspace()
  const [model] = useModel()
  const [tenant, setTenant] = useState(state.tenants[0]?.id || '*')
  const [date, setDate] = useState(todayIso())
  const [slice, setSlice] = useState('')
  const dims = model.dimensions.filter((d) => cube.dimensions.includes(d.id))
  const options = dims.flatMap((d) => [
    ...d.attributes.map((a) => ({ value: `${d.id}|a|${a}`, label: `${d.name} › ${a}` })),
    ...d.hierarchies.map((h) => ({ value: `${d.id}|h|${h.id}`, label: `${d.name} › ${h.name}` })),
  ])
  const [dimId, mode, ref] = slice.split('|')
  const result = cubeSql(model, cube, {
    tenant, date, env: state.env,
    slice: dimId ? { dimId, attr: mode === 'a' ? ref : null, hierId: mode === 'h' ? ref : null } : null,
  })
  return (
    <div>
      <div className="query-form">
        <Field label="Tenant">
          <select className="input" value={tenant} onChange={(e) => setTenant(e.target.value)}>
            {state.tenants.map((t) => <option key={t.id} value={t.id}>{t.id}</option>)}
            <option value="*">Tất cả tenant</option>
          </select>
        </Field>
        <Field label="Ngày dữ liệu"><input type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        <Field label="Phân tích theo">
          <select className="input" value={slice} onChange={(e) => setSlice(e.target.value)}>
            <option value="">Không chia nhóm</option>
            {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </Field>
      </div>
      {result.error ? <Notice tone="warning" title="Chưa tạo được truy vấn">{result.error}</Notice> : (
        <CodeBlock label="DuckDB" code={result.sql}
          actions={<Button size="sm" icon="download" onClick={() => downloadText(`${cube.name}.sql`, result.sql)}>Lưu .sql</Button>} />
      )}
    </div>
  )
}

/* ---------------- dimension ---------------- */

function DimensionDesigner({ dim, onDeleted }) {
  const [model, update] = useModel()
  const [confirm, setConfirm] = useState(false)
  const edit = (fn) => update((m) => fn(m.dimensions.find((d) => d.id === dim.id), m))
  const table = model.tables.find((t) => t.id === dim.table)
  const cols = table?.columns || []

  return (
    <div className="doc">
      <div className="doc-head">
        <Icon name="hierarchy" size={20} />
        <input className="title-input" value={dim.name} onChange={(e) => edit((d) => { d.name = e.target.value })} aria-label="Tên chiều" />
        <span className="grow" />
        <IconButton icon="trash" title="Xoá chiều" onClick={() => setConfirm(true)} />
      </div>
      <div className="doc-body">
        <div className="query-form">
          <Field label="Bảng">
            <select className="input" value={dim.table} onChange={(e) => edit((d, m) => {
              d.table = e.target.value
              const t = m.tables.find((x) => x.id === d.table)
              d.key = t?.columns[0]?.name || ''
              d.attributes = []
              d.hierarchies = []
            })}>
              <option value="">Chọn…</option>
              {model.tables.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </Field>
          <Field label="Khoá">
            <select className="input" value={dim.key} onChange={(e) => edit((d) => { d.key = e.target.value })}>
              {cols.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
            </select>
          </Field>
        </div>

        <h2 className="section-title">Thuộc tính</h2>
        <div className="attr-grid">
          {cols.map((c) => {
            const on = dim.attributes.includes(c.name)
            return (
              <label key={c.name} className={cx('attr', on && 'on')}>
                <input type="checkbox" checked={on} onChange={() => edit((d) => { d.attributes = on ? d.attributes.filter((x) => x !== c.name) : [...d.attributes, c.name] })} />
                <span>{c.name}</span>
                <span className="muted">{TYPE_LABEL[c.type]}</span>
              </label>
            )
          })}
          {cols.length === 0 && <p className="muted">Bảng chưa có cột.</p>}
        </div>

        <h2 className="section-title">Phân cấp</h2>
        {dim.hierarchies.map((h, hi) => (
          <Hierarchy key={h.id} h={h} cols={cols}
            onChange={(fn) => edit((d) => fn(d.hierarchies[hi]))}
            onRemove={() => edit((d) => { d.hierarchies.splice(hi, 1) })} />
        ))}
        <Button icon="plus" disabled={!cols.length} onClick={() => edit((d) => { d.hierarchies.push({ id: uid('h'), name: `Phân cấp ${d.hierarchies.length + 1}`, levels: [] }) })}>Thêm phân cấp</Button>
      </div>
      {confirm && (
        <ConfirmModal title={`Xoá chiều ${dim.name}?`} danger confirmLabel="Xoá" onClose={() => setConfirm(false)}
          onConfirm={() => { update((m) => { m.dimensions = m.dimensions.filter((d) => d.id !== dim.id); m.cubes.forEach((c) => { c.dimensions = c.dimensions.filter((x) => x !== dim.id) }) }); onDeleted() }}>
          Chiều sẽ được gỡ khỏi mọi khối đang dùng.
        </ConfirmModal>
      )}
    </div>
  )
}

function Hierarchy({ h, cols, onChange, onRemove }) {
  const [col, setCol] = useState(cols[0]?.name || '')
  const [part, setPart] = useState('')
  const colType = cols.find((c) => c.name === col)?.type
  const isDate = colType === 'datetime'
  return (
    <div className="hier">
      <div className="hier-head">
        <input className="input hier-name" value={h.name} onChange={(e) => onChange((x) => { x.name = e.target.value })} />
        <IconButton icon="trash" title="Xoá phân cấp" onClick={onRemove} />
      </div>
      <div className="hier-levels">
        {h.levels.length === 0 && <span className="muted">Chưa có cấp nào</span>}
        {h.levels.map((l, i) => (
          <span key={i} className="level">
            {i > 0 && <Icon name="chevron" size={14} className="muted" />}
            <span className="level-chip">
              {levelName(l)}
              <button type="button" aria-label="Bỏ cấp" onClick={() => onChange((x) => { x.levels.splice(i, 1) })}><Icon name="x" size={12} /></button>
            </span>
          </span>
        ))}
      </div>
      <div className="hier-add">
        <select className="input input-sm" value={col} onChange={(e) => { setCol(e.target.value); setPart('') }}>
          {cols.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
        </select>
        {isDate && (
          <select className="input input-sm" value={part} onChange={(e) => setPart(e.target.value)}>
            <option value="">Giá trị gốc</option>
            {DATE_PARTS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
        )}
        <Button size="sm" icon="plus" disabled={!col} onClick={() => onChange((x) => { x.levels.push(part ? { column: col, part } : { column: col }) })}>Thêm cấp</Button>
        {isDate && h.levels.length === 0 && (
          <Button size="sm" onClick={() => onChange((x) => { x.levels = DATE_PARTS.map((p) => ({ column: col, part: p.id })) })}>Năm › Quý › Tháng › Ngày</Button>
        )}
      </div>
    </div>
  )
}
