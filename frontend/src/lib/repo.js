import yaml from "js-yaml";
import schemaJson from "../../../schema/pipeline.schema.json";
import contractMd from "../../../docs/PIPELINE_CONTRACT.md?raw";
import tenantsRaw from "../../../tenants.yaml?raw";
import envExampleRaw from "virtual:repo-env-example"; // xem vite.config.js
import composeRaw from "../../../docker-compose.yml?raw";

const pipelineFiles = import.meta.glob("../../../pipelines/*.{yaml,yml}", {
  query: "?raw",
  import: "default",
  eager: true,
});

export { schemaJson, contractMd };

export const repoPipelines = Object.entries(pipelineFiles)
  .map(([p, text]) => ({ file: "pipelines/" + p.split("/").pop(), text }))
  .sort((a, b) => a.file.localeCompare(b.file));

export function parseTenantsYaml(text) {
  const doc = yaml.load(text) || {};
  return Object.entries(doc.tenants || {}).map(([id, spec]) => ({
    id: String(id),
    pipelines: Array.isArray(spec?.pipelines) ? spec.pipelines.map(String) : [],
  }));
}

export function parseEnvText(text) {
  const out = [];
  for (const line of String(text).split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    let v = m[2].trim();
    if (/^(['"]).*\1$/.test(v)) v = v.slice(1, -1);
    if (!out.some((e) => e.key === m[1])) out.push({ key: m[1], value: v });
  }
  return out;
}

function parseCompose(text) {
  try {
    const doc = yaml.load(text) || {};
    return Object.entries(doc.services || {}).map(([name, s]) => ({
      name,
      image: s.image || "",
      ports: (s.ports || []).map(String),
      environment: s.environment || {},
    }));
  } catch {
    return [];
  }
}

export const repoTenants = parseTenantsYaml(tenantsRaw);
export const repoEnv = parseEnvText(envExampleRaw);
export const composeServices = parseCompose(composeRaw);
export const TENANTS_FILE = "tenants.yaml";
