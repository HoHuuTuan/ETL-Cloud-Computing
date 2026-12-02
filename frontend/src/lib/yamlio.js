import yaml from 'js-yaml'

const TOP_ORDER = ['version', 'name', 'extract', 'transform', 'load']

function orderStep(step) {
  if (!step || typeof step !== 'object' || Array.isArray(step)) return step
  const out = {}
  if ('type' in step) out.type = step.type
  if ('params' in step) out.params = orderParams(step.params)
  for (const [k, v] of Object.entries(step)) if (!(k in out)) out[k] = v
  return out
}
function orderParams(params) {
  if (!params || typeof params !== 'object') return params
  const out = { ...params }
  if (out.right && typeof out.right === 'object') out.right = orderStep(out.right)
  return out
}

export function orderConfig(cfg) {
  if (!cfg || typeof cfg !== 'object') return cfg
  const out = {}
  for (const k of TOP_ORDER) {
    if (!(k in cfg)) continue
    if (k === 'extract' || k === 'load') out[k] = orderStep(cfg[k])
    else if (k === 'transform') out[k] = Array.isArray(cfg[k]) ? cfg[k].map(orderStep) : cfg[k]
    else out[k] = cfg[k]
  }
  for (const [k, v] of Object.entries(cfg)) if (!(k in out)) out[k] = v
  return out
}

export function toYaml(cfg) {
  return yaml.dump(orderConfig(cfg), { lineWidth: 110, noRefs: true, quotingType: '"' })
}

export function toJson(cfg) {
  return JSON.stringify(orderConfig(cfg), null, 2) + '\n'
}

/** Nhận YAML hoặc JSON. Trả { config } hoặc { error }. */
export function parseConfigText(text) {
  const t = String(text || '').trim()
  if (!t) return { error: 'Nội dung trống.' }
  try {
    const config = t.startsWith('{') ? JSON.parse(t) : yaml.load(t)
    if (!config || typeof config !== 'object' || Array.isArray(config)) {
      return { error: 'Cấu hình phải là một object (extract / transform / load).' }
    }
    return { config, format: t.startsWith('{') ? 'json' : 'yaml' }
  } catch (e) {
    const where = e.mark ? ` (dòng ${e.mark.line + 1}, cột ${e.mark.column + 1})` : ''
    return { error: `Không đọc được nội dung${where}: ${e.reason || e.message}` }
  }
}

/** Ghi tenants.yaml theo đúng kiểu tệp gốc trong repo. */
export function tenantsToYaml(tenants) {
  const q = (s) => (/^[A-Za-z0-9_./-]+$/.test(s) ? s : JSON.stringify(s))
  const lines = [
    '# Mỗi tenant chạy danh sách pipeline riêng. Thêm khách hàng mới = thêm vài dòng ở đây.',
    'tenants:',
  ]
  for (const t of tenants) {
    lines.push(`  ${q(t.id)}:`)
    lines.push(`    pipelines: [${t.pipelines.map(q).join(', ')}]`)
  }
  return lines.join('\n') + '\n'
}
