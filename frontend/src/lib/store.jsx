import { createContext, useContext, useEffect, useMemo, useReducer, useState } from 'react'
import { clone, uid } from './util'
import { deleteBlob, getBlob } from './filestore'
import { authHeader } from './auth'

const KEY_PREFIX = 'etl-studio.v3'

const storageKey = (accountId) => `${KEY_PREFIX}:${accountId}`
const blobKey = (accountId, id) => `${accountId}:${id}`

const defaultDb = () => ({ engine: 'postgresql', host: 'localhost', port: '5432', database: '', user: '', password: '', ssl: false, mode: 'table', table: '', query: '' })

export function newFlow(name = 'Luồng mới') {
  return {
    id: uid('f'),
    name,
    source: { kind: 'file', datasetId: null, db: defaultDb() },
    steps: [],
    output: {
      kind: 'file',
      file: { format: 'csv', name: '', sep: ',', bom: true },
      db: { ...defaultDb(), mode: 'append', table: '' },
    },
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }
}

/** Luồng lưu từ bản cũ có thể còn dùng lưu trữ đối tượng (đã bỏ): chuyển về tệp. */
function dropStorage(flow) {
  const clean = ({ storage, ...rest }) => ({ ...rest, kind: rest.kind === 'storage' ? 'file' : rest.kind })
  return { ...flow, source: clean(flow.source), output: clean(flow.output) }
}

function initial(accountId) {
  try {
    const s = JSON.parse(localStorage.getItem(storageKey(accountId)))
    if (s && Array.isArray(s.flows) && s.flows.length) return { ...s, flows: s.flows.map(dropStorage) }
  } catch { /* bỏ qua */ }
  const f = newFlow()
  return { flows: [f], currentId: f.id, datasets: [] }
}

/** Không lưu mật khẩu / khoá bí mật xuống trình duyệt. */
function sanitize(state) {
  const s = clone(state)
  for (const f of s.flows) {
    f.source.db.password = ''
    f.output.db.password = ''
  }
  return s
}

function reducer(s, a) {
  switch (a.type) {
    case 'flow/add': return { ...s, flows: [...s.flows, a.flow], currentId: a.flow.id }
    case 'flow/select': return { ...s, currentId: a.id }
    case 'flow/update': return { ...s, flows: s.flows.map((f) => (f.id === a.flow.id ? { ...a.flow, updatedAt: new Date().toISOString() } : f)) }
    case 'flow/delete': {
      const flows = s.flows.filter((f) => f.id !== a.id)
      if (!flows.length) flows.push(newFlow())
      return { ...s, flows, currentId: s.currentId === a.id ? flows[0].id : s.currentId }
    }
    case 'dataset/add': return { ...s, datasets: [...s.datasets, a.dataset] }
    case 'dataset/update': return { ...s, datasets: s.datasets.map((d) => (d.id === a.dataset.id ? a.dataset : d)) }
    case 'dataset/delete': return {
      ...s,
      datasets: s.datasets.filter((d) => d.id !== a.id),
      flows: s.flows.map((f) => (f.source.datasetId === a.id ? { ...f, source: { ...f.source, datasetId: null } } : f)),
    }
    default: return s
  }
}

const Ctx = createContext(null)

export function StoreProvider({ accountId, children }) {
  const [state, dispatch] = useReducer(reducer, accountId, initial)
  useEffect(() => {
    try { localStorage.setItem(storageKey(accountId), JSON.stringify(sanitize(state))) } catch { /* đầy bộ nhớ */ }
  }, [accountId, state])
  const value = useMemo(() => ({ state, dispatch, accountId }), [accountId, state])
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useStore() {
  return useContext(Ctx)
}

/** [flow, update(mutator)] cho luồng đang mở. */
export function useFlow() {
  const { state, dispatch } = useStore()
  const flow = state.flows.find((f) => f.id === state.currentId) || state.flows[0]
  const update = (mutate) => {
    const next = clone(flow)
    mutate(next)
    dispatch({ type: 'flow/update', flow: next })
  }
  return [flow, update]
}

export async function removeDataset(dispatch, id, accountId) {
  await deleteBlob(blobKey(accountId, id)).catch(() => {})
  dispatch({ type: 'dataset/delete', id })
}

// ---------- nạp & đọc dữ liệu ----------
const cache = new Map()

const OFFLINE = 'Không kết nối được máy chủ xử lý. Hãy chạy: uvicorn etl.api:app --port 8000'

const CLEAN_STEP_NAMES = {
  normalize_values: 'Chuẩn hoá giá trị',
  rename_columns: 'Đổi tên cột',
  drop_duplicates: 'Loại dòng trùng lặp',
  cast_types: 'Đổi kiểu dữ liệu',
  handle_nulls: 'Xử lý ô trống',
  filter_rows: 'Lọc dòng',
  join: 'Ghép bảng',
  aggregate: 'Nhóm và tổng hợp',
}

function cleaningErrorInVietnamese(error) {
  const message = String(error?.message || error || '')
  const stepMatch = message.match(/^([a-z_]+):\s*(.*)$/i)
  const stepName = stepMatch && CLEAN_STEP_NAMES[stepMatch[1]]
  let detail = stepMatch ? stepMatch[2] : message

  const missingColumn = detail.match(/(?:KeyError:\s*)?['\"]([^'\"]+)['\"]$/)
  if (missingColumn) return `${stepName ? `${stepName}: ` : ''}Không tìm thấy cột “${missingColumn[1]}” trong dữ liệu.`
  const badNumber = detail.match(/could not convert string to ['\"]?(float|int)['\"]?:\s*['\"]([^'\"]+)['\"]/i)
  if (badNumber) return `${stepName ? `${stepName}: ` : ''}Giá trị “${badNumber[2]}” không chuyển được thành ${badNumber[1].toLowerCase() === 'int' ? 'số nguyên' : 'số thập phân'}. Hãy kiểm tra cột đã chọn.`
  const badDate = detail.match(/(?:unable to parse string|unknown datetime string format|time data)\s*['\"]?([^'\"]+)['\"]?/i)
  if (badDate) return `${stepName ? `${stepName}: ` : ''}Giá trị “${badDate[1].trim()}” không đúng định dạng ngày hoặc ngày giờ.`
  const mergeTypes = detail.match(/merge on (\w+) and (\w+) columns? for key ['\"]([^'\"]+)['\"]/i)
  if (mergeTypes) return `Ghép bảng: Cột khoá “${mergeTypes[3]}” khác kiểu dữ liệu (${mergeTypes[1]} và ${mergeTypes[2]}). Hãy đổi hai cột về cùng kiểu rồi thử lại.`
  if (/no common columns to perform merge/i.test(detail)) return 'Ghép bảng: Hai bảng không có cột khoá chung. Hãy chọn cột khoá tương ứng ở cả hai bảng.'
  if (/columns overlap but no suffix/i.test(detail)) return 'Ghép bảng: Hai bảng có cột trùng tên ngoài cột khoá. Hãy đổi tên cột ở một bảng trước khi ghép.'
  if (/no numeric types to aggregate|agg function failed/i.test(detail)) return `${stepName ? `${stepName}: ` : ''}Cột được chọn không phù hợp với hàm tổng hợp. Hãy chọn cột số hoặc đổi hàm.`
  if (/không có cột|không hợp lệ|thiếu tham số|cần 'on'/i.test(detail)) {
    return `${stepName ? `${stepName}: ` : ''}${detail}`
  }
  if (/could not convert|unable to parse|cannot convert|invalid literal/i.test(detail)) {
    return `${stepName ? `${stepName}: ` : ''}Không chuyển đổi được giá trị. Hãy kiểm tra dữ liệu và kiểu cột đã chọn.`
  }
  if (/not supported between instances|invalid comparison|cannot compare/i.test(detail)) {
    return `${stepName ? `${stepName}: ` : ''}Không thể so sánh các giá trị khác kiểu dữ liệu. Hãy kiểm tra cột và giá trị lọc.`
  }
  if (/already exists|cannot insert|duplicate.*column/i.test(detail)) {
    return `${stepName ? `${stepName}: ` : ''}Tên cột kết quả đã tồn tại. Hãy chọn tên khác.`
  }
  if (stepName) return `${stepName} chưa thực hiện được. Lý do chi tiết từ máy chủ: ${detail || 'không có nội dung lỗi.'}`
  if (message.startsWith('Không kết nối được máy chủ')) return message
  if (/Không làm sạch được dữ liệu/i.test(message)) {
    const reason = message.replace(/^.*?Không làm sạch được dữ liệu:\s*/i, '').trim()
    return `Làm sạch tự động chưa hoàn tất. Lý do chi tiết từ máy chủ: ${reason || 'máy chủ không trả nội dung lỗi.'}`
  }
  return `Không thể làm sạch dữ liệu. Lý do chi tiết: ${message || 'máy chủ không trả nội dung lỗi.'}`
}

/** Gọi API backend (kèm token đăng nhập); lỗi thì ném Error với thông báo của backend. */
export async function callApi(path, { json, form } = {}) {
  const headers = { ...authHeader(), ...(json ? { 'Content-Type': 'application/json' } : {}) }
  const res = await fetch(path, { method: 'POST', headers, body: json ? JSON.stringify(json) : form })
    .catch(() => { throw new Error(OFFLINE) })
  if (res.ok) return res
  const body = await res.json().catch(() => null)
  throw new Error(typeof body?.detail === 'string' ? body.detail : `Máy chủ báo lỗi ${res.status}`)
}

/** Đọc tệp bằng extractor ở backend: POST /api/extract -> { table, format, sheets?, sheet? }. */
async function extractFile(blob, name, opts = {}) {
  const form = new FormData()
  form.append('file', blob, name)
  form.append('record_path', opts.recordPath || '')
  form.append('sheet', opts.sheet || '')
  return (await callApi('/api/extract', { form })).json()
}

async function loadTable(ds, accountId) {
  const key = `${accountId}:${ds.id}|${JSON.stringify(ds.options || {})}`
  if (cache.has(key)) return cache.get(key)
  const p = (async () => {
    const blob = await getBlob(blobKey(accountId, ds.id))
    if (!blob) throw new Error('Không còn nội dung tệp trong trình duyệt. Hãy nhập lại tệp.')
    return extractFile(blob, ds.name, ds.options)
  })()
  cache.set(key, p)
  p.catch(() => cache.delete(key))
  return p
}

/** Đọc nhiều bộ dữ liệu: { [id]: { status, table, error, format, sep } } */
export function useTables(ids) {
  const { state, accountId } = useStore()
  const list = ids.filter(Boolean).map((id) => state.datasets.find((d) => d.id === id)).filter(Boolean)
  const sig = list.map((d) => `${d.id}|${JSON.stringify(d.options || {})}`).join(';')
  const [res, setRes] = useState({})
  useEffect(() => {
    let alive = true
    setRes((r) => Object.fromEntries(list.map((d) => [d.id, r[d.id]?.sig === sig ? r[d.id] : { status: 'loading' }])))
    list.forEach((d) => {
      loadTable(d, accountId).then(
        (out) => alive && setRes((r) => ({ ...r, [d.id]: { status: 'ready', sig, ...out } })),
        (e) => alive && setRes((r) => ({ ...r, [d.id]: { status: 'error', sig, error: e.message } })),
      )
    })
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig])
  return res
}

/** Dữ liệu nguồn + kết quả làm sạch tự động của luồng. */
export function usePipeline(flow) {
  const srcId = flow.source.kind === 'file' ? flow.source.datasetId : null
  const joinIds = (flow.steps || []).filter((step) => step.type === 'join').map((step) => step.params?.right_dataset_id).filter(Boolean)
  const tables = useTables([srcId, ...joinIds])
  const source = srcId ? tables[srcId] || { status: 'loading' } : { status: flow.source.kind === 'file' ? 'empty' : 'remote' }
  const [run, setRun] = useState(null)
  const stepsSignature = JSON.stringify(flow.steps || [])
  const joinSignature = joinIds.map((id) => `${id}:${tables[id]?.status || 'loading'}`).join('|')
  useEffect(() => {
    if (source.status !== 'ready') { setRun(null); return undefined }
    let alive = true
    setRun({ loading: true, steps: [], output: null, error: null })
    cleanTable(source.table).then(async (cleanedResult) => {
      if (!alive) return
      if (cleanedResult.error || !(flow.steps || []).length) {
        setRun(cleanedResult)
        return
      }
      try {
        const steps = (flow.steps || []).map((step) => {
          if (step.type !== 'join') return step
          const datasetId = step.params?.right_dataset_id
          const right = tables[datasetId]
          if (!datasetId || right?.status !== 'ready') throw new Error('Bảng dùng để ghép chưa sẵn sàng. Hãy kiểm tra tệp nguồn phụ.')
          const { right_dataset_id, ...params } = step.params
          return { ...step, params: { ...params, right_table: right.table } }
        })
        const response = await callApi('/api/transform', { json: { table: cleanedResult.output, steps } })
        const transformed = await response.json()
        if (alive) setRun({ steps: [...cleanedResult.steps, ...(flow.steps || [])], output: transformed.table, error: null })
      } catch (error) {
        if (alive) setRun({ steps: cleanedResult.steps, output: null, error: cleaningErrorInVietnamese(error) })
      }
    })
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source.status, source.table, stepsSignature, joinSignature])
  return { source, run, tables }
}

// ---------- làm sạch: backend chạy toàn bộ (POST /api/clean, các transformer trong etl/transformers) ----------
const cleaned = new WeakMap()
/** Kết quả làm sạch của một bảng (nhớ lại để không gọi backend lặp lại); lỗi thì lần sau gọi lại. */
function cleanTable(table) {
  if (!cleaned.has(table)) {
    cleaned.set(table, callApi('/api/clean', { json: { table } })
      .then((r) => r.json())
      .then((r) => ({ steps: r.steps, output: r.table, error: null }))
      .catch((e) => {
        cleaned.delete(table)
        return { steps: [], output: null, error: cleaningErrorInVietnamese(e) }
      }))
  }
  return cleaned.get(table)
}
