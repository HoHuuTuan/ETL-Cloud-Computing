import { stepsOf } from "./contract";

export const TENANT_RE = /^[A-Za-z0-9_-]{1,64}$/;
export const ENV_RE = /\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g;

export function walk(obj, fn) {
  if (typeof obj === "string") return fn(obj);
  if (Array.isArray(obj)) return obj.map((x) => walk(x, fn));
  if (obj && typeof obj === "object")
    return Object.fromEntries(
      Object.entries(obj).map(([k, v]) => [k, walk(v, fn)]),
    );
  return obj;
}

export function renderPlaceholders(cfg, tenantId, runDate) {
  return walk(cfg, (s) =>
    s.split("{{tenant_id}}").join(tenantId).split("{{run_date}}").join(runDate),
  );
}

export function envRefs(cfg) {
  const found = new Map();
  walk(cfg, (s) => {
    for (const m of s.matchAll(ENV_RE)) {
      if (!found.has(m[1]))
        found.set(m[1], {
          name: m[1],
          hasDefault: m[2] !== undefined,
          defaultValue: m[2],
        });
    }
    return s;
  });
  return [...found.values()];
}

const MINIO_MODULES = new Set(["minio", "parquet_minio"]);

export function implicitEnv(cfg) {
  const need = new Set();
  for (const { step } of stepsOf(cfg)) {
    if (!MINIO_MODULES.has(step?.type)) continue;
    const p = step.params || {};
    if (!p.endpoint) need.add("MINIO_ENDPOINT");
    if (!p.access_key) need.add("MINIO_ACCESS_KEY");
    if (!p.secret_key) need.add("MINIO_SECRET_KEY");
    if (p.secure === undefined) need.add("MINIO_SECURE");
  }
  return [...need];
}

export function buildKey(
  { tenantId, runDate, runId },
  dataset = "data",
  prefix = "",
) {
  const [y, m, d] = runDate.split("-");
  const name = runId ? `${dataset}-${runId}` : dataset;
  const parts = prefix ? [prefix.replace(/^\/+|\/+$/g, "")] : [];
  parts.push(tenantId, y, m, d, `${name}.parquet`);
  return parts.join("/");
}

export function outputUri(cfg, tenantId, runDate, runId = "") {
  const load = cfg?.load;
  if (!load || load.type !== "parquet_minio") return null;
  const p = renderPlaceholders(load.params || {}, tenantId, runDate);
  if (!p.bucket) return null;
  return `s3://${p.bucket}/${buildKey({ tenantId, runDate, runId }, p.dataset || "data", p.prefix || "")}`;
}

export function maskUrl(url) {
  return String(url || "").replace(
    /(:\/\/[^:/@]+:)([^@/]+)@/,
    (_, a) => `${a}••••@`,
  );
}

export function describeSource(step) {
  const p = step?.params || {};
  switch (step?.type) {
    case "csv":
      return { label: "Tệp CSV", value: p.path };
    case "json":
      return { label: p.lines ? "Tệp JSON Lines" : "Tệp JSON", value: p.path };
    case "sql":
      return { label: "Cơ sở dữ liệu", value: maskUrl(p.url) };
    case "minio":
      return {
        label: "Object MinIO",
        value: `s3://${p.bucket || "?"}/${p.object_name || "?"}`,
      };
    default:
      return { label: step?.type || "—", value: "" };
  }
}
