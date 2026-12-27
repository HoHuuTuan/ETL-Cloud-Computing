import { useState } from 'react'
import Icon from './Icon'
import { Button, ConfirmModal, Modal } from './ui'
import { newFlow, useFlow, useStore } from '../lib/store'
import { useNavigate } from 'react-router-dom'

export default function FlowControls() {
  const { state, dispatch } = useStore()
  const [flow, update] = useFlow()
  const navigate = useNavigate()
  const [renaming, setRenaming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [name, setName] = useState(flow.name)
  const [error, setError] = useState('')

  function createFlow() {
    const next = newFlow(`Luồng mới ${state.flows.length + 1}`)
    dispatch({ type: 'flow/add', flow: next })
    navigate('/nguon')
  }

  function openRename() {
    setName(flow.name)
    setError('')
    setRenaming(true)
  }

  function saveName() {
    const nextName = name.trim()
    if (!nextName) {
      setError('Tên luồng không được để trống.')
      return
    }
    update((current) => { current.name = nextName })
    setRenaming(false)
  }

  return (
    <div className="flow-controls">
      <label className="flow-select">
        <Icon name="flow" size={16} />
        <span className="sr-only">Chọn luồng</span>
        <select aria-label="Chọn luồng" value={flow.id} onChange={(event) => dispatch({ type: 'flow/select', id: event.target.value })}>
          {state.flows.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
        <Icon name="chevronDown" size={14} />
      </label>
      <Button icon="plus" onClick={createFlow}>Tạo luồng mới</Button>
      <Button size="sm" icon="rename" onClick={openRename}>Đổi tên</Button>
      <Button size="sm" icon="trash" className="flow-delete" onClick={() => setDeleting(true)}>Xóa luồng</Button>
      {renaming && (
        <Modal title="Đổi tên luồng" onClose={() => setRenaming(false)} width={440} footer={
          <><Button onClick={() => setRenaming(false)}>Huỷ</Button><Button variant="primary" onClick={saveName}>Lưu tên</Button></>
        }>
          <label className="field">
            <span className="field-label">Tên luồng</span>
            <input className="input" autoFocus maxLength={100} value={name} onChange={(event) => { setName(event.target.value); setError('') }} onKeyDown={(event) => event.key === 'Enter' && saveName()} />
            {error && <span className="field-error">{error}</span>}
          </label>
        </Modal>
      )}
      {deleting && (
        <ConfirmModal title={`Xóa “${flow.name}”?`} danger confirmLabel="Xóa luồng" onClose={() => setDeleting(false)}
          onConfirm={() => { dispatch({ type: 'flow/delete', id: flow.id }); navigate('/nguon', { replace: true }) }}>
          Thao tác này sẽ xóa cấu hình của luồng. Các tệp đã tải lên vẫn được giữ để dùng trong luồng khác.
        </ConfirmModal>
      )}
    </div>
  )
}
