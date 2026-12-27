import { useState } from 'react'
import Icon from './Icon'
import { Button, IconButton } from './ui'
import { Field, Select } from './inputs'
import { useTables } from '../lib/store'

const OP_OPTIONS = [
  ['eq', 'Bằng'], ['ne', 'Khác'], ['gt', 'Lớn hơn'], ['ge', 'Lớn hơn hoặc bằng'],
  ['lt', 'Nhỏ hơn'], ['le', 'Nhỏ hơn hoặc bằng'], ['contains', 'Có chứa'],
  ['in', 'Thuộc danh sách'], ['not_in', 'Không thuộc danh sách'], ['is_null', 'Đang trống'], ['not_null', 'Không trống'],
]
const AGG_OPTIONS = [['sum', 'Tổng'], ['mean', 'Trung bình'], ['min', 'Nhỏ nhất'], ['max', 'Lớn nhất'], ['count', 'Đếm'], ['nunique', 'Đếm giá trị khác nhau'], ['median', 'Trung vị']]
const TYPE_OPTIONS = [['int', 'Số nguyên'], ['float', 'Số thập phân'], ['str', 'Văn bản'], ['bool', 'Đúng / sai'], ['date', 'Ngày'], ['datetime', 'Ngày giờ']]
const STEP_LABEL = { rename_columns: 'Đổi tên cột', cast_types: 'Đổi kiểu dữ liệu', filter_rows: 'Lọc dòng', aggregate: 'Nhóm và tổng hợp', join: 'Ghép bảng' }

function parseValue(raw, op, column) {
  if (op === 'is_null' || op === 'not_null') return undefined
  const values = op === 'in' || op === 'not_in' ? raw.split(',').map((value) => value.trim()).filter(Boolean) : [raw]
  const convert = (value) => {
    if (column?.type === 'int' || column?.type === 'float') return Number(value)
    if (column?.type === 'bool') return ['true', '1', 'yes'].includes(String(value).toLowerCase())
    return value
  }
  const parsed = values.map(convert)
  return op === 'in' || op === 'not_in' ? parsed : parsed[0]
}

function stepSummary(step) {
  if (step.type === 'filter_rows') {
    const condition = step.params.conditions?.[0]
    const op = OP_OPTIONS.find(([value]) => value === condition?.op)?.[1] || condition?.op
    return `${condition?.column || 'cột'} ${op}${condition?.value == null ? '' : ` ${Array.isArray(condition.value) ? condition.value.join(', ') : condition.value}`}`
  }
  if (step.type === 'aggregate') {
    const [name, [column, fn]] = Object.entries(step.params.aggs || {})[0] || []
    return `${(step.params.group_by || []).join(', ')} · ${column || ''} → ${name || ''} (${fn || ''})`
  }
  if (step.type === 'rename_columns') {
    const [from, to] = Object.entries(step.params.mapping || {})[0] || []
    return `${from || 'cột'} → ${to || ''}`
  }
  if (step.type === 'cast_types') {
    const [column, type] = Object.entries(step.params.columns || {})[0] || []
    return `${column || 'cột'} → ${TYPE_OPTIONS.find(([value]) => value === type)?.[1] || type || ''}`
  }
  const p = step.params
  return `${p.left_on || p.on || 'khoá'} ↔ ${p.right_on || p.on || 'khoá'} · ${p.how || 'left'}`
}

export default function TransformEditor({ flow, update, datasets, columns }) {
  const tables = useTables(datasets.map((dataset) => dataset.id))
  const [kind, setKind] = useState('filter_rows')
  const [filterColumn, setFilterColumn] = useState('')
  const [filterOp, setFilterOp] = useState('eq')
  const [filterValue, setFilterValue] = useState('')
  const [groupColumn, setGroupColumn] = useState('')
  const [aggregateColumn, setAggregateColumn] = useState('')
  const [aggregateFn, setAggregateFn] = useState('sum')
  const [aggregateName, setAggregateName] = useState('tong_gia_tri')
  const [renameFrom, setRenameFrom] = useState('')
  const [renameTo, setRenameTo] = useState('')
  const [castColumn, setCastColumn] = useState('')
  const [castType, setCastType] = useState('float')
  const [rightDatasetId, setRightDatasetId] = useState('')
  const [leftKey, setLeftKey] = useState('')
  const [rightKey, setRightKey] = useState('')
  const [joinType, setJoinType] = useState('left')
  const [error, setError] = useState('')
  const availableColumns = columns || []
  const availableDatasets = datasets.filter((dataset) => dataset.id !== flow.source.datasetId)
  const activeRightDatasetId = rightDatasetId || availableDatasets[0]?.id || ''
  const selectedRight = tables[activeRightDatasetId]
  const rightColumns = selectedRight?.status === 'ready' ? selectedRight.table.columns : []
  const currentFilterColumn = availableColumns.find((column) => column.name === filterColumn) || availableColumns[0]

  function addStep() {
    let step
    if (kind === 'rename_columns') {
      const column = availableColumns.find((item) => item.name === renameFrom) || availableColumns[0]
      const nextName = renameTo.trim()
      if (!column || !nextName) return setError('Chọn cột và nhập tên mới.')
      if (availableColumns.some((item) => item.name === nextName && item.name !== column.name)) return setError('Tên cột mới đã tồn tại.')
      step = { type: kind, params: { mapping: { [column.name]: nextName } } }
    } else if (kind === 'cast_types') {
      const column = availableColumns.find((item) => item.name === castColumn) || availableColumns[0]
      if (!column) return setError('Chưa có cột dữ liệu để đổi kiểu.')
      step = { type: kind, params: { columns: { [column.name]: castType }, errors: 'coerce' } }
    } else if (kind === 'filter_rows') {
      const column = currentFilterColumn
      if (!column) return setError('Chưa có cột dữ liệu để lọc.')
      if (!['is_null', 'not_null'].includes(filterOp) && !filterValue.trim()) return setError('Nhập giá trị cần lọc.')
      const value = parseValue(filterValue, filterOp, column)
      if (typeof value === 'number' && Number.isNaN(value)) return setError('Giá trị lọc phải là số hợp lệ.')
      step = { type: kind, params: { conditions: [{ column: column.name, op: filterOp, ...(value === undefined ? {} : { value }) }] } }
    } else if (kind === 'aggregate') {
      const group = availableColumns.find((column) => column.name === groupColumn) || availableColumns[0]
      const source = availableColumns.find((column) => column.name === aggregateColumn) || availableColumns.find((column) => ['int', 'float'].includes(column.type))
      const outputName = aggregateName.trim()
      if (!group || !source || !outputName) return setError('Chọn cột nhóm, cột tính toán và tên cột kết quả.')
      step = { type: kind, params: { group_by: [group.name], aggs: { [outputName]: [source.name, aggregateFn] } } }
    } else {
      const right = availableDatasets.find((dataset) => dataset.id === activeRightDatasetId)
      if (!right || selectedRight?.status !== 'ready') return setError('Chọn và chờ tải xong một tệp khác để ghép.')
      const left = availableColumns.find((column) => column.name === leftKey) || availableColumns[0]
      const rightColumn = rightColumns.find((column) => column.name === rightKey) || rightColumns[0]
      if (!left || !rightColumn) return setError('Hai bảng cần có cột khoá để ghép.')
      const params = { right_dataset_id: right.id, how: joinType }
      if (left.name === rightColumn.name) params.on = left.name
      else { params.left_on = left.name; params.right_on = rightColumn.name }
      step = { type: kind, params }
    }
    update((current) => { current.steps = [...(current.steps || []), step] })
    setError('')
  }

  function removeStep(index) {
    update((current) => { current.steps = (current.steps || []).filter((_, i) => i !== index) })
  }

  return (
    <section className="card span-all transform-editor">
      <div className="card-head">
        <div className="transform-title"><span className="transform-title-icon"><Icon name="filter" size={17} /></span><div><h2>Thao tác làm sạch bổ sung</h2><p>Lọc dòng, ghép bảng hoặc tổng hợp dữ liệu. Các thao tác chạy theo thứ tự bên dưới.</p></div></div>
      </div>
      <div className="card-body">
        <div className="transform-builder">
          <Field label="Thao tác">
            <Select value={kind} onChange={(value) => { setKind(value); setError('') }} options={Object.entries(STEP_LABEL).map(([value, label]) => [value, label])} />
          </Field>
          {kind === 'filter_rows' && <>
            <Field label="Cột"><Select value={currentFilterColumn?.name || ''} onChange={setFilterColumn} options={availableColumns.map((column) => [column.name, column.name])} /></Field>
            <Field label="Điều kiện"><Select value={filterOp} onChange={setFilterOp} options={OP_OPTIONS} /></Field>
            {!['is_null', 'not_null'].includes(filterOp) && <Field label="Giá trị"><input className="input" value={filterValue} onChange={(event) => setFilterValue(event.target.value)} placeholder={filterOp === 'in' || filterOp === 'not_in' ? 'vd: A, B, C' : 'Nhập giá trị'} /></Field>}
          </>}
          {kind === 'rename_columns' && <>
            <Field label="Cột hiện tại"><Select value={renameFrom || availableColumns[0]?.name || ''} onChange={setRenameFrom} options={availableColumns.map((column) => [column.name, column.name])} /></Field>
            <Field label="Tên mới"><input className="input" value={renameTo} onChange={(event) => setRenameTo(event.target.value)} placeholder="ten_cot_moi" /></Field>
          </>}
          {kind === 'cast_types' && <>
            <Field label="Cột"><Select value={castColumn || availableColumns[0]?.name || ''} onChange={setCastColumn} options={availableColumns.map((column) => [column.name, column.name])} /></Field>
            <Field label="Kiểu dữ liệu"><Select value={castType} onChange={setCastType} options={TYPE_OPTIONS} /></Field>
          </>}
          {kind === 'aggregate' && <>
            <Field label="Nhóm theo"><Select value={groupColumn || availableColumns[0]?.name || ''} onChange={setGroupColumn} options={availableColumns.map((column) => [column.name, column.name])} /></Field>
            <Field label="Cột cần tính"><Select value={aggregateColumn || availableColumns.find((column) => ['int', 'float'].includes(column.type))?.name || availableColumns[0]?.name || ''} onChange={setAggregateColumn} options={availableColumns.map((column) => [column.name, column.name])} /></Field>
            <Field label="Phép tính"><Select value={aggregateFn} onChange={setAggregateFn} options={AGG_OPTIONS} /></Field>
            <Field label="Tên cột kết quả"><input className="input" value={aggregateName} onChange={(event) => setAggregateName(event.target.value)} /></Field>
          </>}
          {kind === 'join' && <>
            <Field label="Ghép với tệp"><Select value={activeRightDatasetId} onChange={(value) => { setRightDatasetId(value); setLeftKey(''); setRightKey('') }} options={availableDatasets.map((dataset) => [dataset.id, dataset.name])} /></Field>
            <Field label="Khoá ở bảng hiện tại"><Select value={leftKey || availableColumns[0]?.name || ''} onChange={setLeftKey} options={availableColumns.map((column) => [column.name, column.name])} /></Field>
            <Field label="Khoá ở tệp ghép"><Select value={rightKey || rightColumns[0]?.name || ''} onChange={setRightKey} options={rightColumns.map((column) => [column.name, column.name])} /></Field>
            <Field label="Kiểu ghép"><Select value={joinType} onChange={setJoinType} options={[["left", "Giữ mọi dòng bảng hiện tại"], ["inner", "Chỉ dòng khớp"], ["right", "Giữ mọi dòng tệp ghép"], ["outer", "Giữ tất cả dòng"]]} /></Field>
          </>}
          <Button variant="primary" icon="plus" onClick={addStep}>Thêm thao tác</Button>
        </div>
        {error && <div className="transform-error" role="alert">{error}</div>}
        <div className="transform-step-list">
          {!flow.steps?.length && <p className="transform-empty">Chưa có thao tác bổ sung. Làm sạch tự động vẫn chạy như trước.</p>}
          {(flow.steps || []).map((step, index) => (
            <div className="transform-step-row" key={`${step.type}-${index}`}>
              <span className="transform-step-index">{String(index + 1).padStart(2, '0')}</span>
              <span className="transform-step-name">{STEP_LABEL[step.type] || step.type}</span>
              <span className="transform-step-detail">{stepSummary(step)}</span>
              <IconButton icon="trash" title="Xóa thao tác" onClick={() => removeStep(index)} />
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}
