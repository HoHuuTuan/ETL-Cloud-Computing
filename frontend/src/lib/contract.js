import Ajv2020 from "ajv/dist/2020";
import { schemaJson, contractMd } from "./repo";

export const KINDS = ["extractor", "transformer", "loader"];
export const KIND_LABEL = {
  extractor: "Extract",
  transformer: "Transform",
  loader: "Load",
};
const KIND_DEF = {
  extractor: "extractorStep",
  transformer: "transformerStep",
  loader: "loaderStep",
};

const TITLES = {};
for (const line of contractMd.split(/\r?\n/)) {
  const m = line.match(/^### `(\w+)` [–-] (.+)$/);
  if (m) TITLES[m[1]] = m[2].trim();
}

export const MODULES = Object.fromEntries(
  KINDS.map((kind) => {
    const def = schemaJson.$defs[KIND_DEF[kind]];
    const list = def.allOf.map((rule) => {
      const name = rule.if.properties.type.const;
      const params = rule.then.properties.params;
      return {
        kind,
        name,
        title: TITLES[name] || name,
        params,
        properties: params.properties || {},
        required: params.required || [],
        needsParams: (rule.then.required || []).includes("params"),
        anyOf: params.anyOf || null,
      };
    });
    return [kind, list];
  }),
);

export const getModule = (kind, name) =>
  MODULES[kind]?.find((m) => m.name === name) || null;
export const allModules = () => KINDS.flatMap((k) => MODULES[k]);
export const CONTRACT_VERSION = schemaJson.properties?.version?.const ?? 1;

export function typeLabel(s) {
  if (!s) return "bất kỳ";
  if (s.$ref) return "bước extractor";
  if (s.enum) return "lựa chọn";
  if (s.oneOf) return s.oneOf.map(typeLabel).join(" | ");
  if (s.type === "array") {
    if (s.prefixItems) return "cặp giá trị";
    if (s.items?.type === "object") return "danh sách điều kiện";
    return s.items ? `danh sách ${typeLabel(s.items)}` : "danh sách";
  }
  if (s.type === "object") return "ánh xạ";
  return (
    {
      string: "chuỗi",
      boolean: "true/false",
      integer: "số nguyên",
      number: "số",
    }[s.type] || "bất kỳ"
  );
}

function toJsPattern(p) {
  return p.replace(
    /\(\?i:([^()]*)\)/g,
    (_, body) =>
      "(?:" +
      body.replace(/\\.|[a-zA-Z]/g, (c) =>
        c.length === 2 ? c : `[${c.toLowerCase()}${c.toUpperCase()}]`,
      ) +
      ")",
  );
}
function patch(node) {
  if (Array.isArray(node)) return node.map(patch);
  if (node && typeof node === "object") {
    const out = {};
    for (const [k, v] of Object.entries(node))
      out[k] =
        k === "pattern" && typeof v === "string" ? toJsPattern(v) : patch(v);
    return out;
  }
  return node;
}

const ajv = new Ajv2020({ allErrors: true, strict: false, verbose: true });
const validateFn = ajv.compile(patch(schemaJson));

const TYPE_VN = {
  string: "chuỗi",
  object: "object",
  array: "danh sách",
  boolean: "true/false",
  integer: "số nguyên",
  number: "số",
};
const fmt = (v) => (typeof v === "string" ? v : JSON.stringify(v));

function message(e) {
  const p = e.params || {};
  switch (e.keyword) {
    case "required":
      return `thiếu trường bắt buộc "${p.missingProperty}"`;
    case "additionalProperties":
      return `tham số không có trong hợp đồng: "${p.additionalProperty}"`;
    case "enum":
      return `giá trị ${fmt(e.data)} không hợp lệ — chọn một trong: ${p.allowedValues.map(fmt).join(", ")}`;
    case "const":
      return `phải bằng ${fmt(p.allowedValue)}`;
    case "type":
      return `phải là ${TYPE_VN[p.type] || p.type}`;
    case "pattern":
      if (e.instancePath.endsWith("/query"))
        return "chỉ cho phép câu lệnh SELECT hoặc WITH";
      if (e.instancePath.endsWith("/dataset"))
        return "chỉ gồm chữ, số, _ . - và không bắt đầu bằng . hoặc -";
      if (e.instancePath.endsWith("/prefix")) return "chỉ gồm chữ, số, _ / -";
      return "không đúng định dạng";
    case "minItems":
      return `cần ít nhất ${p.limit} phần tử`;
    case "maxItems":
      return `tối đa ${p.limit} phần tử`;
    case "minProperties":
      return `cần ít nhất ${p.limit} mục`;
    case "anyOf":
      if (Array.isArray(e.schema) && e.schema.every((s) => s.required)) {
        return (
          "thiếu tham số, cần một trong các tổ hợp: " +
          e.schema.map((s) => s.required.join(" + ")).join(" hoặc ")
        );
      }
      return "không khớp điều kiện nào";
    case "oneOf":
      return "phải là chuỗi hoặc danh sách chuỗi";
    default:
      return e.message || "không hợp lệ";
  }
}

/**
 * @returns {{path:string, field:string|null, message:string}[]}
 */
export function validateConfig(cfg) {
  if (validateFn(cfg)) return [];
  const raw = (validateFn.errors || []).filter((e) => e.keyword !== "if");
  const combos = raw.filter(
    (e) => e.keyword === "anyOf" || e.keyword === "oneOf",
  );
  const out = [];
  const seen = new Set();
  for (const e of raw) {
    const isChild = combos.some(
      (c) =>
        c !== e &&
        e.schemaPath.startsWith(c.schemaPath + "/") &&
        e.instancePath.startsWith(c.instancePath),
    );
    if (isChild) continue;
    const path = e.instancePath.replace(/^\//, "") || "(gốc)";
    const field =
      e.params?.missingProperty || e.params?.additionalProperty || null;
    const item = { path, field, message: message(e) };
    const key = path + "|" + field + "|" + item.message;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(item);
    }
  }
  return out;
}

export const errorTarget = (e) =>
  e.field ? (e.path === "(gốc)" ? e.field : `${e.path}/${e.field}`) : e.path;
/** Nhãn đường dẫn hiển thị cho người dùng, vd "transform/3/params › columns". */
export const errorLabel = (e) =>
  e.field ? (e.path === "(gốc)" ? e.field : `${e.path} › ${e.field}`) : e.path;

/** Các bước của pipeline, kèm cả nguồn phải của join (extractor lồng). */
export function stepsOf(cfg) {
  const out = [];
  if (!cfg || typeof cfg !== "object") return out;
  if (cfg.extract)
    out.push({ path: "extract", kind: "extractor", step: cfg.extract });
  (Array.isArray(cfg.transform) ? cfg.transform : []).forEach((t, i) => {
    out.push({ path: `transform/${i}`, kind: "transformer", step: t });
    const right = t?.params?.right;
    if (t?.type === "join" && right && typeof right === "object") {
      out.push({
        path: `transform/${i}/params/right`,
        kind: "extractor",
        step: right,
        nested: true,
      });
    }
  });
  if (cfg.load) out.push({ path: "load", kind: "loader", step: cfg.load });
  return out;
}

/** Bước gốc (extract | transform/i | load) chứa một đường dẫn lỗi. */
export function rootStepOf(path) {
  const m = String(path).match(/^(extract|load|transform\/\d+)/);
  return m ? m[1] : null;
}
