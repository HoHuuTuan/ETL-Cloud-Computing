import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button, Modal } from './ui'
import { useWorkspace, uniquePipelineId } from '../lib/store'
import { CONTRACT_VERSION } from '../lib/contract'
import { clone, slugify } from '../lib/util'

const FILE_RE = /^[A-Za-z0-9_-]+$/

export function blankConfig(name, dataset) {
  return {
    version: CONTRACT_VERSION,
    name,
    extract: { type: 'csv', params: { path: 'sample_data/{{tenant_id}}_orders.csv' } },
    transform: [],
    load: { type: 'parquet_minio', params: { bucket: 'curated', dataset: dataset || 'data' } },
  }
}

export default function CreatePipelineModal({ onClose, initialConfig, initialName = '', title = 'Tạo gói ETL' }) {
  const { state, dispatch } = useWorkspace()
  const navigate = useNavigate()
  const [name, setName] = useState(initialName || initialConfig?.name || '')
  const [file, setFile] = useState(slugify(initialName || initialConfig?.name || ''))
  const [fileTouched, setFileTouched] = useState(false)
  const [base, setBase] = useState(initialConfig ? '__given' : '__blank')

  const fileName = fileTouched ? file : slugify(name)
  const fullPath = `pipelines/${fileName}.yaml`
  const fileError = !fileName ? 'Nhập tên tệp.'
    : !FILE_RE.test(fileName) ? 'Chỉ dùng chữ, số, _ và -.'
      : state.pipelines.some((p) => p.file === fullPath) ? 'Đã có pipeline dùng tệp này.' : null

  const create = () => {
    if (fileError) return
    let config
    if (base === '__given') config = clone(initialConfig)
    else if (base === '__blank') config = blankConfig(name || fileName, fileName)
    else config = clone(state.pipelines.find((p) => p.id === base)?.config || {})
    config = { version: config.version ?? CONTRACT_VERSION, name: name || fileName, ...config, ...(name ? { name } : {}) }
    const id = uniquePipelineId(state.pipelines, fileName)
    dispatch({ type: 'pipeline/add', pipeline: { id, file: fullPath, config, repo: null, parseError: null, updatedAt: new Date().toISOString() } })
    onClose()
    navigate(`/etl/${id}`)
  }

  return (
    <Modal title={title} onClose={onClose} footer={
      <>
        <Button onClick={onClose}>Huỷ</Button>
        <Button variant="primary" onClick={create} disabled={!!fileError}>Tạo gói</Button>
      </>
    }>
      <form className="form-stack" onSubmit={(e) => { e.preventDefault(); create() }}>
        <label className="form-row">
          <span className="form-label">Tên gói</span>
          <input className="input" autoFocus value={name} placeholder="vd: Doanh thu theo khách hàng"
            onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="form-row">
          <span className="form-label">Tên tệp</span>
          <div className="input-affix">
            <span className="affix">pipelines/</span>
            <input className="input mono" value={fileName} spellCheck={false}
              onChange={(e) => { setFileTouched(true); setFile(e.target.value) }} />
            <span className="affix">.yaml</span>
          </div>
          {fileError ? <span className="form-error">{fileError}</span>
            : null}
        </label>
        {!initialConfig && (
          <label className="form-row">
            <span className="form-label">Bắt đầu từ</span>
            <select className="input" value={base} onChange={(e) => setBase(e.target.value)}>
              <option value="__blank">Cấu hình tối thiểu (CSV → Parquet)</option>
              {state.pipelines.map((p) => <option key={p.id} value={p.id}>Sao chép {p.file}</option>)}
            </select>
          </label>
        )}
        <button type="submit" hidden />
      </form>
    </Modal>
  )
}
