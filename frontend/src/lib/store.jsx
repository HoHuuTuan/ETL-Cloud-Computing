
import { createContext, useContext, useEffect, useMemo, useReducer } from 'react'
import { repoPipelines, repoTenants, repoEnv } from './repo'
import { parseConfigText } from './yamlio'
import { analyzePipeline } from './analysis'
import { checkEnvAgainstCompose } from './envcheck'
import { baseName, clone, stableStringify, uid } from './util'
import { seedJobs, seedModel } from './model'

const STORAGE_KEY = 'etl-console.workspace.v1'
const VERSION = 2

function pipelineFromRepo({ file, text }) {
  const { config, error } = parseConfigText(text)
  return {
    id: baseName(file),
    file,
    config: config || {},
    repo: config ? clone(config) : null,
    parseError: error || null,
    updatedAt: null,
  }
}

export function seedWorkspace() {
  const pipelines = repoPipelines.map(pipelineFromRepo)
  return {
    version: VERSION,
    pipelines,
    tenants: clone(repoTenants),
    model: seedModel(pipelines, repoTenants),
    jobs: seedJobs(),
    env: clone(repoEnv),
    runs: [],
    imports: [],
    prefs: { shell: 'bash' },
    seededAt: new Date().toISOString(),
  }
}

function load() {
  try {
    const s = JSON.parse(localStorage.getItem(STORAGE_KEY))
    if (s && (s.version === 1 || s.version === VERSION) && Array.isArray(s.pipelines)) {
      const seed = seedWorkspace()
      return { ...seed, ...s, version: VERSION, model: s.model || seed.model, jobs: s.jobs || seed.jobs }
    }
  } catch { /* hỏng -> khởi tạo lại */ }
  return seedWorkspace()
}

export function uniquePipelineId(pipelines, base) {
  const ids = new Set(pipelines.map((p) => p.id))
  if (base && !ids.has(base)) return base
  let i = 2
  while (ids.has(`${base}_${i}`)) i++
  return base ? `${base}_${i}` : uid('p')
}

const now = () => new Date().toISOString()

function reducer(s, a) {
  switch (a.type) {
    case 'pipeline/add':
      return { ...s, pipelines: [...s.pipelines, a.pipeline] }
    case 'pipeline/update':
      return { ...s, pipelines: s.pipelines.map((p) => (p.id === a.id ? { ...p, config: a.config, parseError: null, updatedAt: now() } : p)) }
    case 'pipeline/rename': {
      const old = s.pipelines.find((p) => p.id === a.id)?.file
      if (!old || old === a.file) return s
      return {
        ...s,
        pipelines: s.pipelines.map((p) => (p.id === a.id ? { ...p, file: a.file, updatedAt: now() } : p)),
        tenants: s.tenants.map((t) => ({ ...t, pipelines: t.pipelines.map((f) => (f === old ? a.file : f)) })),
      }
    }
    case 'pipeline/delete': {
      const f = s.pipelines.find((p) => p.id === a.id)?.file
      return {
        ...s,
        pipelines: s.pipelines.filter((p) => p.id !== a.id),
        tenants: s.tenants.map((t) => ({ ...t, pipelines: t.pipelines.filter((x) => x !== f) })),
      }
    }
    case 'pipeline/revert':
      return { ...s, pipelines: s.pipelines.map((p) => (p.id === a.id && p.repo ? { ...p, config: clone(p.repo), updatedAt: now() } : p)) }
    case 'pipeline/reloadFromRepo': {
      const src = repoPipelines.find((r) => r.file === a.file)
      if (!src) return s
      const fresh = pipelineFromRepo(src)
      const exists = s.pipelines.find((p) => p.file === a.file)
      if (!exists) return { ...s, pipelines: [...s.pipelines, { ...fresh, id: uniquePipelineId(s.pipelines, fresh.id) }] }
      return { ...s, pipelines: s.pipelines.map((p) => (p.file === a.file ? { ...fresh, id: p.id } : p)) }
    }
    case 'tenant/add':
      if (s.tenants.some((t) => t.id === a.id)) return s
      return { ...s, tenants: [...s.tenants, { id: a.id, pipelines: a.pipelines || [] }] }
    case 'tenant/delete':
      return { ...s, tenants: s.tenants.filter((t) => t.id !== a.id) }
    case 'tenant/toggle':
      return {
        ...s,
        tenants: s.tenants.map((t) => (t.id !== a.id ? t : {
          ...t,
          pipelines: t.pipelines.includes(a.file) ? t.pipelines.filter((f) => f !== a.file) : [...t.pipelines, a.file],
        })),
      }
    case 'tenant/move':
      return {
        ...s,
        tenants: s.tenants.map((t) => {
          if (t.id !== a.id) return t
          const list = [...t.pipelines]
          const j = a.index + a.delta
          if (j < 0 || j >= list.length) return t
          ;[list[a.index], list[j]] = [list[j], list[a.index]]
          return { ...t, pipelines: list }
        }),
      }
    case 'tenant/replaceAll':
      return { ...s, tenants: a.tenants }
    case 'model/set':
      return { ...s, model: a.model }
    case 'jobs/set':
      return { ...s, jobs: a.jobs }
    case 'env/set':
      return { ...s, env: a.env }
    case 'runs/import':
      return {
        ...s,
        runs: [...a.runs.map((r) => ({ ...r, id: uid('r'), batch: a.batch })), ...s.runs],
        imports: [{ id: a.batch, name: a.name, at: now(), count: a.runs.length }, ...s.imports],
      }
    case 'runs/removeBatch':
      return { ...s, runs: s.runs.filter((r) => r.batch !== a.batch), imports: s.imports.filter((i) => i.id !== a.batch) }
    case 'runs/clear':
      return { ...s, runs: [], imports: [] }
    case 'prefs/set':
      return { ...s, prefs: { ...s.prefs, ...a.prefs } }
    case 'workspace/reset':
      return seedWorkspace()
    case 'workspace/replace':
      return { ...seedWorkspace(), ...a.workspace }
    default:
      return s
  }
}

const Ctx = createContext(null)

export function WorkspaceProvider({ children }) {
  const [state, dispatch] = useReducer(reducer, undefined, load)

  useEffect(() => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)) } catch { /* hết dung lượng */ }
  }, [state])

  const analysis = useMemo(
    () => Object.fromEntries(state.pipelines.map((p) => [p.id, analyzePipeline(p)])),
    [state.pipelines],
  )
  const envIssues = useMemo(() => checkEnvAgainstCompose(state.env), [state.env])

  const repoDrift = useMemo(() => repoPipelines.flatMap((r) => {
    const fresh = parseConfigText(r.text).config
    const p = state.pipelines.find((x) => x.file === r.file)
    if (!p) return [{ file: r.file, kind: 'new' }]
    if (fresh && p.repo && stableStringify(fresh) !== stableStringify(p.repo)) return [{ file: r.file, kind: 'changed' }]
    return []
  }), [state.pipelines])

  const value = useMemo(() => ({ state, dispatch, analysis, envIssues, repoDrift }), [state, analysis, envIssues, repoDrift])
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useWorkspace() {
  const v = useContext(Ctx)
  if (!v) throw new Error('useWorkspace phải nằm trong WorkspaceProvider')
  return v
}

export const WORKSPACE_KEY = STORAGE_KEY

export function useModel() {
  const { state, dispatch } = useWorkspace()
  const update = (mutate) => {
    const next = clone(state.model)
    mutate(next)
    dispatch({ type: 'model/set', model: next })
  }
  return [state.model, update]
}

export function useJobs() {
  const { state, dispatch } = useWorkspace()
  const update = (mutate) => {
    const next = clone(state.jobs)
    mutate(next)
    dispatch({ type: 'jobs/set', jobs: next })
  }
  return [state.jobs, update]
}
