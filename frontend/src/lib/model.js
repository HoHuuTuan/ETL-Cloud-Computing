import { uid } from "./util";

const sampleFiles = import.meta.glob("../../../sample_data/*.csv", {
  query: "?raw",
  import: "default",
  eager: true,
});
const SAMPLE = Object.fromEntries(
  Object.entries(sampleFiles).map(([p, t]) => [
    "sample_data/" + p.split("/").pop(),
    t,
  ]),
);

export const TYPE_LABEL = {
  int: "Số nguyên",
  float: "Số thực",
  text: "Văn bản",
  datetime: "Ngày giờ",
  bool: "Đúng/Sai",
  auto: "Tự động",
};
const CAST = {
  int: "int",
  integer: "int",
  float: "float",
  double: "float",
  str: "text",
  string: "text",
  bool: "bool",
  boolean: "bool",
  datetime: "datetime",
  timestamp: "datetime",
  date: "datetime",
};

export const AGGS = [
  { id: "sum", label: "Tổng", sql: (c) => `SUM(${c})` },
  { id: "count", label: "Đếm", sql: (c) => `COUNT(${c})` },
  {
    id: "distinct",
    label: "Đếm khác nhau",
    sql: (c) => `COUNT(DISTINCT ${c})`,
  },
  { id: "avg", label: "Trung bình", sql: (c) => `AVG(${c})` },
  { id: "min", label: "Nhỏ nhất", sql: (c) => `MIN(${c})` },
  { id: "max", label: "Lớn nhất", sql: (c) => `MAX(${c})` },
];
export const DATE_PARTS = [
  { id: "year", label: "Năm" },
  { id: "quarter", label: "Quý" },
  { id: "month", label: "Tháng" },
  { id: "day", label: "Ngày" },
];

// ---------- suy ra cột của dataset từ cấu hình pipeline ----------
function csvHeader(path, tenants) {
  const candidates = path.includes("{{tenant_id}}")
    ? tenants.map((t) => path.split("{{tenant_id}}").join(t))
    : [path];
  for (const c of candidates) {
    const text = SAMPLE[c.replace(/^\.\//, "")];
    if (text)
      return text
        .split(/\r?\n/)[0]
        .split(",")
        .map((s) => s.trim().replace(/^"|"$/g, ""));
  }
  return null;
}

function splitTop(s) {
  const out = [];
  let depth = 0,
    cur = "";
  for (const ch of s) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out;
}

function selectColumns(query) {
  const m = String(query || "")
    .replace(/\s+/g, " ")
    .match(/^\s*select\s+(?:distinct\s+)?(.+?)\s+from\s/i);
  if (!m || /(^|,|\.)\s*\*/.test(m[1])) return null;
  return splitTop(m[1]).map((part) => {
    const p = part.trim();
    const alias =
      p.match(/\s+as\s+("?)([\w]+)\1$/i) || p.match(/\s("?)([A-Za-z_]\w*)\1$/);
    if (alias && /\s/.test(p)) return alias[2];
    return p.split(".").pop().replace(/"/g, "");
  });
}

export function inferColumns(cfg, tenants = []) {
  const ex = cfg?.extract;
  const p = ex?.params || {};
  let names = null;
  if (ex?.type === "sql") names = selectColumns(p.query);
  else if (ex?.type === "csv")
    names = p.usecols || csvHeader(p.path || "", tenants);
  let complete = !!names;
  let cols = (names || []).map((n) => ({ name: n, type: "auto" }));
  const find = (n) => cols.find((c) => c.name === n);

  for (const t of Array.isArray(cfg?.transform) ? cfg.transform : []) {
    const q = t?.params || {};
    switch (t?.type) {
      case "cast_types":
        for (const [c, typ] of Object.entries(q.columns || {})) {
          const col =
            find(c) || (cols.push({ name: c, type: "auto" }), find(c));
          col.type = CAST[String(typ).toLowerCase()] || "auto";
        }
        break;
      case "rename_columns":
        for (const [a, b] of Object.entries(q.mapping || {})) {
          const col = find(a);
          if (col) col.name = b;
          else if (!find(b)) cols.push({ name: b, type: "auto" });
        }
        break;
      case "join": {
        const right = inferColumns(
          { extract: q.right, transform: [] },
          tenants,
        );
        const keys = new Set([].concat(q.on || q.right_on || []));
        const suffix = q.suffixes?.[1] ?? "_right";
        for (const c of right.columns) {
          if (keys.has(c.name)) continue;
          cols.push({ ...c, name: find(c.name) ? c.name + suffix : c.name });
        }
        complete = complete && right.complete;
        break;
      }
      case "aggregate": {
        const before = cols;
        cols = (q.group_by || []).map((g) => ({
          name: g,
          type: before.find((c) => c.name === g)?.type || "auto",
        }));
        for (const [out, pair] of Object.entries(q.aggs || {})) {
          const fn = Array.isArray(pair) ? pair[1] : "";
          const src = before.find((c) => c.name === pair?.[0]);
          const type = ["count", "nunique"].includes(fn)
            ? "int"
            : ["sum", "mean", "median", "std"].includes(fn)
              ? "float"
              : src?.type || "auto";
          cols.push({ name: out, type });
        }
        complete = true;
        break;
      }
      default:
    }
  }
  const seen = new Set();
  return {
    columns: cols.filter((c) => !seen.has(c.name) && seen.add(c.name)),
    complete,
  };
}

/** Các dataset Parquet mà pipeline ghi ra (Data Source). */
export function datasetsOf(pipelines, tenants = []) {
  const map = new Map();
  for (const p of pipelines) {
    const l = p.config?.load;
    if (l?.type !== "parquet_minio" || !l.params?.bucket) continue;
    const { bucket, dataset = "data", prefix = "" } = l.params;
    const key = `${bucket}/${prefix}/${dataset}`;
    if (!map.has(key))
      map.set(key, {
        key,
        bucket,
        dataset,
        prefix,
        pipeline: p.file,
        pipelineName: p.config?.name || p.file,
        ...inferColumns(p.config, tenants),
      });
  }
  return [...map.values()];
}

export function seedModel(pipelines, tenants) {
  const ds = datasetsOf(
    pipelines,
    tenants.map((t) => t.id),
  );
  const tables = ds.map((d, i) => ({
    id: "t_" + d.dataset,
    name: d.dataset,
    bucket: d.bucket,
    dataset: d.dataset,
    prefix: d.prefix,
    pipeline: d.pipeline,
    role: "dimension",
    columns: d.columns.map((c) => ({ ...c })),
    x: 40 + (i % 3) * 320,
    y: 40 + Math.floor(i / 3) * 280,
  }));
  const model = { tables, relations: [], dimensions: [], cubes: [] };
  // Mô hình mẫu theo dữ liệu của etl/devtools/seed.py: đơn hàng (fact) — khách hàng (dimension)
  const fact = tables.find((t) => t.dataset === "orders_clean");
  const cust = tables.find((t) => t.dataset === "customers_clean");
  if (fact) {
    fact.role = "fact";
    fact.x = 40;
    fact.y = 60;
  }
  if (fact && cust) {
    cust.x = 420;
    cust.y = 60;
    if (!cust.columns.some((c) => c.name === "customer_id"))
      cust.columns.unshift({ name: "customer_id", type: "int" });
    model.relations.push({
      id: uid("rel"),
      from: { table: fact.id, column: "customer_id" },
      to: { table: cust.id, column: "customer_id" },
    });
    model.dimensions.push({
      id: "d_customer",
      name: "Khách hàng",
      table: cust.id,
      key: "customer_id",
      attributes: cust.columns.map((c) => c.name),
      hierarchies: [],
    });
    model.cubes.push({
      id: "c_orders",
      name: "Đơn hàng",
      fact: fact.id,
      measures: [
        { id: uid("m"), name: "Doanh thu", column: "amount", agg: "sum" },
        { id: uid("m"), name: "Số đơn", column: "order_id", agg: "count" },
      ],
      dimensions: ["d_customer"],
      calculations: [
        {
          id: uid("calc"),
          name: "Giá trị trung bình đơn",
          expr: "[Doanh thu] / [Số đơn]",
        },
      ],
      kpis: [
        {
          id: uid("kpi"),
          name: "Doanh thu theo mục tiêu",
          value: "Doanh thu",
          target: 1000,
        },
      ],
    });
  }
  const other = tables.filter((t) => t !== fact && t !== cust);
  other.forEach((t, i) => {
    t.x = 40 + i * 380;
    t.y = 360;
  });
  return model;
}

// ---------- truy vấn DuckDB ----------
const qi = (s) => `"${String(s).replace(/"/g, '""')}"`;

export function tablePath(t, tenant, date) {
  const [y, m, d] = date.split("-");
  const pre = t.prefix ? t.prefix.replace(/^\/+|\/+$/g, "") + "/" : "";
  return `s3://${t.bucket}/${pre}${tenant}/${y}/${m}/${d}/${t.dataset}.parquet`;
}

function levelExpr(alias, col, part) {
  const c = `${alias}.${qi(col)}`;
  if (part === "year") return `EXTRACT(year FROM ${c})`;
  if (part === "quarter") return `EXTRACT(quarter FROM ${c})`;
  if (part === "month") return `EXTRACT(month FROM ${c})`;
  if (part === "day") return `CAST(${c} AS DATE)`;
  return c;
}
export const levelName = (l) =>
  l.part
    ? `${DATE_PARTS.find((p) => p.id === l.part)?.label} (${l.column})`
    : l.column;

/** Biểu thức tính toán: chỉ cho phép [Tên chỉ số], số, + - * / ( ). */
export function compileExpr(expr, lookup) {
  const missing = [];
  const sql = String(expr || "").replace(/\[([^\]]+)\]/g, (_, n) => {
    const v = lookup(n.trim());
    if (!v) {
      missing.push(n.trim());
      return "0";
    }
    return `(${v})`;
  });
  const rest = String(expr || "").replace(/\[[^\]]+\]/g, "");
  if (!String(expr || "").trim()) return { error: "Biểu thức trống." };
  if (!/^[\d\s.+\-*/()]*$/.test(rest))
    return { error: "Chỉ dùng [Tên chỉ số], số và các phép + - * / ( )." };
  if (missing.length)
    return { error: `Không có chỉ số: ${missing.join(", ")}` };
  return { sql };
}

export function cubeSql(model, cube, { tenant, date, slice, env = [] }) {
  const T = (id) => model.tables.find((t) => t.id === id);
  const fact = T(cube.fact);
  if (!fact) return { error: "Khối chưa có bảng sự kiện." };
  if (!cube.measures.length) return { error: "Khối chưa có chỉ số đo nào." };
  const all = tenant === "*";
  const tn = all ? "*" : tenant;
  // Đọc nhiều tenant cùng lúc: lấy tenant_id từ đường dẫn (…/<tenant>/YYYY/MM/DD/<dataset>.parquet)
  // và ghép theo cả tenant để dữ liệu của các tenant không trộn vào nhau.
  const src = (t) =>
    all
      ? `read_parquet('${tablePath(t, tn, date)}', filename = true)`
      : `read_parquet('${tablePath(t, tn, date)}')`;
  const tenantOf = (a) =>
    `regexp_extract(${a}.filename, '([^/\\\\]+)[/\\\\]\\d{4}[/\\\\]\\d{2}[/\\\\]\\d{2}[/\\\\][^/\\\\]+$', 1)`;
  const joins = [];
  const groups = all ? [`${tenantOf("f")} AS "tenant_id"`] : [];

  if (slice?.dimId) {
    const dim = model.dimensions.find((d) => d.id === slice.dimId);
    const dt = dim && T(dim.table);
    if (!dt) return { error: "Chiều chưa gắn với bảng." };
    let alias = "f";
    if (dt.id !== fact.id) {
      const r =
        model.relations.find(
          (x) => x.from.table === fact.id && x.to.table === dt.id,
        ) ||
        model.relations.find(
          (x) => x.to.table === fact.id && x.from.table === dt.id,
        );
      if (!r)
        return {
          error: `Chưa có quan hệ giữa ${fact.name} và ${dt.name} trong sơ đồ.`,
        };
      const fk = r.from.table === fact.id ? r.from.column : r.to.column;
      const pk = r.from.table === fact.id ? r.to.column : r.from.column;
      alias = "d";
      joins.push(
        `LEFT JOIN ${src(dt)} AS d ON f.${qi(fk)} = d.${qi(pk)}${all ? ` AND ${tenantOf("f")} = ${tenantOf("d")}` : ""}`,
      );
    }
    const h =
      slice.hierId && dim.hierarchies.find((x) => x.id === slice.hierId);
    const levels = h
      ? h.levels
      : [{ column: slice.attr || dim.key || dim.attributes[0] }];
    for (const l of levels)
      if (l.column)
        groups.push(
          `${levelExpr(alias, l.column, l.part)} AS ${qi(levelName(l))}`,
        );
  }

  const measureSql = Object.fromEntries(
    cube.measures.map((m) => [
      m.name,
      (AGGS.find((a) => a.id === m.agg) || AGGS[0]).sql(`f.${qi(m.column)}`),
    ]),
  );
  const calcSql = {};
  const lookup = (n) => measureSql[n] || calcSql[n];
  const select = [...groups];
  for (const m of cube.measures)
    select.push(`${measureSql[m.name]} AS ${qi(m.name)}`);
  for (const c of cube.calculations) {
    const r = compileExpr(c.expr, lookup);
    if (r.error) return { error: `${c.name}: ${r.error}` };
    calcSql[c.name] = r.sql;
    select.push(`${r.sql} AS ${qi(c.name)}`);
  }
  for (const k of cube.kpis) {
    const v = lookup(k.value);
    if (!v) return { error: `KPI ${k.name}: chưa chọn giá trị.` };
    const target = Number(k.target) || 0;
    select.push(`${target} AS ${qi(k.name + " - mục tiêu")}`);
    select.push(
      `CASE WHEN ${v} >= ${target} THEN 'Đạt' WHEN ${v} >= ${target * 0.9} THEN 'Gần đạt' ELSE 'Chưa đạt' END AS ${qi(k.name + " - trạng thái")}`,
    );
  }

  const get = (k, d) => env.find((e) => e.key === k)?.value || d;
  const header = [
    "INSTALL httpfs; LOAD httpfs;",
    `SET s3_endpoint = '${get("MINIO_ENDPOINT", "localhost:9000")}';`,
    `SET s3_use_ssl = ${get("MINIO_SECURE", "false").toLowerCase() === "true"};`,
    "SET s3_url_style = 'path';",
    `SET s3_access_key_id = '${get("MINIO_ACCESS_KEY", "")}';`,
    `SET s3_secret_access_key = '${get("MINIO_SECRET_KEY", "")}';`,
  ];
  const body = [
    "SELECT",
    "  " + select.join(",\n  "),
    `FROM ${src(fact)} AS f`,
    ...joins,
    groups.length ? `GROUP BY ${groups.map((_, i) => i + 1).join(", ")}` : null,
    groups.length ? `ORDER BY ${groups.map((_, i) => i + 1).join(", ")}` : null,
  ].filter(Boolean);
  return { sql: header.join("\n") + "\n\n" + body.join("\n") + ";" };
}

export function seedJobs() {
  return [
    {
      id: "job_daily",
      name: "Nạp dữ liệu hằng ngày",
      enabled: true,
      time: "02:00",
      frequency: "daily",
      steps: [{ id: uid("s"), kind: "run-all" }],
    },
  ];
}
