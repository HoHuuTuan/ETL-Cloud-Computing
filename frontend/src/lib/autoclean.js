import {
  cleanText,
  fromDayFirst,
  fromDecimalComma,
  isNull,
  parseDate,
  TYPE_LABEL,
} from "./engine";

// Các chuỗi pandas coi là giá trị thiếu khi đọc tệp
export const NULL_TOKENS = [
  "#N/A",
  "#N/A N/A",
  "#NA",
  "-1.#IND",
  "-1.#QNAN",
  "-NaN",
  "-nan",
  "1.#IND",
  "1.#QNAN",
  "<NA>",
  "N/A",
  "NA",
  "NULL",
  "NaN",
  "None",
  "n/a",
  "nan",
  "null",
];

const INT_RE = /^[-+]?\d+$/;
const NUM_RE = /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/;
const DATE_RE = /^\d{4}-\d{1,2}-\d{1,2}$/;
const DATETIME_RE =
  /^\d{4}-\d{1,2}-\d{1,2}[ T]\d{1,2}:\d{2}(:\d{2}(\.\d+)?)?Z?$/;
const BOOL_S = new Set(["true", "false"]);
const FILL_TEXT = "Không xác định";
const MAX_FILL_RATIO = 0.3;

const fmt = (n) => n.toLocaleString("vi-VN");

/** Tên cột chuẩn: chữ thường, không dấu, nối bằng dấu gạch dưới. */
export function snakeName(name) {
  const s = String(name)
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/([a-z0-9])([A-Z][a-z])/g, "$1_$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return s ? (/^\d/.test(s) ? `cot_${s}` : s) : "";
}

const isIdName = (name) => /(^|_)(id|ma|code|key|uuid)($|_)/.test(name);
const nonNull = (t, c) => t.rows.map((r) => r[c]).filter((v) => !isNull(v));

// ---------- lập từng bước ----------
// Số kiểu Việt Nam: 1.234,5 hoặc 12,5 (dấu phẩy thập phân)
const VN_NUM_RE = /^[-+]?(\d{1,3}(\.\d{3})+|\d+)(,\d+)?$/;
const DMY_RE =
  /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})( \d{1,2}:\d{2}(:\d{2})?)?$/;

function planNormalize(t) {
  const tokens = new Set(NULL_TOKENS);
  let trimmed = 0,
    nulled = 0;
  const emptyCols = [];
  for (const c of t.columns) {
    let kept = 0;
    for (const r of t.rows) {
      const v = r[c.name];
      if (typeof v !== "string") {
        if (!isNull(v)) kept++;
        continue;
      }
      const s = cleanText(v, tokens);
      if (s === null) nulled++;
      else {
        if (s !== v) trimmed++;
        kept++;
      }
    }
    if (!kept && t.rows.length) emptyCols.push(c.name);
  }
  const nulledText = t.rows.length
    ? nulled -
      emptyCols.reduce(
        (a, c) => a + t.rows.filter((r) => typeof r[c] === "string").length,
        0,
      )
    : 0;
  const lines = [];
  if (trimmed) lines.push(`Bỏ khoảng trắng thừa ở ${fmt(trimmed)} ô`);
  if (nulledText > 0)
    lines.push(`${fmt(nulledText)} ô ghi "N/A", "null"… được coi là ô trống`);
  if (emptyCols.length)
    lines.push(
      `Bỏ ${emptyCols.length} cột không có dữ liệu: ${emptyCols.join(", ")}`,
    );
  const any = trimmed || nulled || emptyCols.length;
  return {
    step: any
      ? {
          type: "normalize_values",
          params: {
            trim: true,
            nullTokens: NULL_TOKENS,
            dropColumns: emptyCols,
          },
        }
      : null,
    lines,
    highlight: [],
  };
}

function planRename(t) {
  const used = new Set();
  const mapping = [];
  t.columns.forEach((c, i) => {
    const base = snakeName(c.name) || `cot_${i + 1}`;
    let name = base,
      k = 2;
    while (used.has(name)) name = `${base}_${k++}`;
    used.add(name);
    if (name !== c.name) mapping.push({ from: c.name, to: name });
  });
  return {
    step: mapping.length
      ? { type: "rename_columns", params: { mapping } }
      : null,
    lines: mapping.map((m) => `${m.from} → ${m.to}`),
    highlight: mapping.map((m) => m.to),
  };
}

function detectType(values) {
  const s = values.map((v) => String(v).trim());
  // Số có số 0 ở đầu (mã, số điện thoại) giữ nguyên dạng văn bản
  if (s.some((x) => /^[-+]?0\d/.test(x) || /\d{16,}/.test(x))) return null;
  if (s.every((x) => INT_RE.test(x))) return "int";
  if (s.every((x) => NUM_RE.test(x))) return "float";
  if (s.every((x) => BOOL_S.has(x.toLowerCase()))) return "bool";
  // Ngày phải có thật (vd. không nhận 2026-13-45) để không mất dữ liệu khi chuyển kiểu
  if (s.some((x) => Number.isNaN(parseDate(x)))) return null;
  if (s.every((x) => DATE_RE.test(x))) return "date";
  if (s.every((x) => DATE_RE.test(x) || DATETIME_RE.test(x))) {
    return s.every(
      (x) => DATE_RE.test(x) || /[ T]0{1,2}:00(:00(\.0+)?)?Z?$/.test(x),
    )
      ? "date"
      : "datetime";
  }
  return null;
}

/** Giá trị văn bản sau khi bỏ khoảng trắng và ký hiệu thiếu (chỉ để nhận diện, không đổi bảng). */
function peekValues(t, name, tokens) {
  const out = [];
  for (const r of t.rows) {
    const v = r[name];
    if (typeof v !== "string") {
      if (!isNull(v)) out.push(v);
      continue;
    }
    const s = cleanText(v, tokens);
    if (s !== null) out.push(s);
  }
  return out;
}

function planCast(t) {
  const tokens = new Set(NULL_TOKENS);
  const columns = [];
  const lines = [];
  for (const c of t.columns) {
    if (c.type !== "string") continue;
    const v = peekValues(t, c.name, tokens);
    if (!v.length || !v.every((x) => typeof x === "string")) continue;
    // Số kiểu Việt Nam 1.234,5 (dấu phẩy thập phân) và ngày 29/11/2026 (ngày trước, tháng sau)
    let hint = null;
    let probe = v;
    if (
      v.every((x) => VN_NUM_RE.test(x)) &&
      v.some((x) =>
        /,\d{1,2}$|,\d{4,}$|\.\d{3}(\.\d{3})*,|^\d{1,3}(\.\d{3}){2,}$/.test(x),
      )
    ) {
      hint = "decimalComma";
      probe = v.map(fromDecimalComma);
    } else {
      const m = v.map((x) => x.match(DMY_RE));
      if (m.every(Boolean)) {
        const firstBig = m.some((x) => +x[1] > 12),
          secondBig = m.some((x) => +x[2] > 12);
        if (
          !(secondBig && !firstBig) &&
          v.every((x) => !Number.isNaN(parseDate(fromDayFirst(x))))
        ) {
          hint = "dayFirst";
          probe = v.map(fromDayFirst);
        }
      }
    }
    const type = detectType(probe);
    if (!type) continue;
    columns.push({ column: c.name, type, ...(hint ? { [hint]: true } : {}) });
    const note =
      hint === "decimalComma"
        ? " (số dạng 1.234,5)"
        : hint === "dayFirst"
          ? " (ngày dạng 29/11/2026)"
          : "";
    lines.push(`${c.name}: văn bản → ${TYPE_LABEL[type].toLowerCase()}${note}`);
  }
  return {
    step: columns.length
      ? {
          type: "cast_types",
          params: { columns, errors: "coerce", nullTokens: NULL_TOKENS },
        }
      : null,
    lines,
    highlight: columns.map((x) => x.column),
  };
}

function planDropRows(t) {
  if (!t.columns.length) return { steps: [], lines: [] };
  const all = t.columns.map((c) => c.name);
  const emptyRows = t.rows.filter((r) => all.every((c) => isNull(r[c]))).length;
  // Cột mã định danh (id, mã…) gần như không lặp: dòng thiếu mã không dùng được
  const ids = t.columns
    .filter((c) => {
      if (!isIdName(c.name)) return false;
      const v = nonNull(t, c.name);
      // chỉ áp dụng khi cột mã có dữ liệu ở phần lớn các dòng
      return (
        v.length >= t.rows.length * (1 - MAX_FILL_RATIO) &&
        v.length < t.rows.length &&
        new Set(v.map(String)).size >= v.length * 0.95
      );
    })
    .map((c) => c.name);
  const steps = [];
  const lines = [];
  if (emptyRows) {
    steps.push({
      type: "handle_nulls",
      params: { fillStat: [], fill: [], dropColumns: all, dropHow: "all" },
    });
    lines.push(`Bỏ ${fmt(emptyRows)} dòng hoàn toàn trống`);
  }
  if (ids.length) {
    const missing = t.rows.filter(
      (r) => ids.some((c) => isNull(r[c])) && !all.every((c) => isNull(r[c])),
    ).length;
    if (missing) {
      steps.push({
        type: "handle_nulls",
        params: { fillStat: [], fill: [], dropColumns: ids, dropHow: "any" },
      });
      lines.push(
        `Bỏ ${fmt(missing)} dòng thiếu mã định danh (${ids.join(", ")})`,
      );
    }
  }
  return { steps, lines };
}

function planDedup(t) {
  if (!t.columns.length) return { step: null, lines: [] };
  const keys = new Set();
  let dup = 0;
  for (const r of t.rows) {
    const k = JSON.stringify(t.columns.map((c) => r[c.name] ?? null));
    if (keys.has(k)) dup++;
    else keys.add(k);
  }
  return {
    step: dup
      ? { type: "drop_duplicates", params: { columns: [], keep: "first" } }
      : null,
    lines: dup
      ? [`Bỏ ${fmt(dup)} dòng lặp lại, giữ lần xuất hiện đầu tiên`]
      : [],
  };
}

function median(v) {
  const s = [...v].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function planFill(t) {
  const fillStat = [],
    fill = [],
    lines = [],
    skipped = [],
    highlight = [];
  const n = t.rows.length;
  for (const c of t.columns) {
    const v = nonNull(t, c.name);
    const miss = n - v.length;
    if (!miss || !v.length) continue;
    if (miss / n > MAX_FILL_RATIO) {
      skipped.push(c.name);
      continue;
    }
    if (c.type === "float") {
      fillStat.push({ column: c.name, stat: "median" });
      lines.push(`${c.name}: điền ${fmt(miss)} ô bằng trung vị`);
    } else if (c.type === "int") {
      if (isIdName(c.name)) continue;
      const m = median(v);
      if (Number.isInteger(m))
        fillStat.push({ column: c.name, stat: "median" });
      else fill.push({ column: c.name, value: Math.round(m) });
      lines.push(`${c.name}: điền ${fmt(miss)} ô bằng trung vị`);
    } else if (c.type === "bool") {
      fillStat.push({ column: c.name, stat: "mode" });
      lines.push(`${c.name}: điền ${fmt(miss)} ô bằng giá trị phổ biến nhất`);
    } else if (c.type === "string") {
      const distinct = new Set(v).size;
      if (distinct <= 30 && distinct <= v.length / 2) {
        fill.push({ column: c.name, value: FILL_TEXT });
        lines.push(`${c.name}: điền ${fmt(miss)} ô bằng "${FILL_TEXT}"`);
      } else continue;
    } else continue;
    highlight.push(c.name);
  }
  if (skipped.length)
    lines.push(
      `Giữ trống ${skipped.join(", ")} vì thiếu quá ${Math.round(MAX_FILL_RATIO * 100)}% dữ liệu`,
    );
  return {
    step:
      fillStat.length || fill.length
        ? {
            type: "handle_nulls",
            params: { fillStat, fill, dropColumns: [], dropHow: "any" },
          }
        : null,
    lines,
    highlight,
  };
}

export const STAGES = [
  {
    key: "cast",
    title: "Nhận diện kiểu dữ liệu",
    icon: "cube",
    plan: planCast,
  },
  {
    key: "normalize",
    title: "Chuẩn hoá giá trị",
    icon: "type",
    plan: planNormalize,
  },
  {
    key: "rename",
    title: "Chuẩn hoá tên cột",
    icon: "rename",
    plan: planRename,
  },
  {
    key: "dedup",
    title: "Loại dòng trùng lặp",
    icon: "layers",
    plan: planDedup,
  },
  {
    key: "droprows",
    title: "Bỏ dòng không dùng được",
    icon: "filter",
    plan: planDropRows,
  },
  { key: "fill", title: "Xử lý giá trị thiếu", icon: "fill", plan: planFill },
];

/**
 * Chạy toàn bộ quy trình làm sạch.
 * Trả về { stages: [{ key, title, icon, lines, steps, rowsIn, rowsOut, table, highlight, error }], steps, output, error }
 */
/** Đổi một bước sang đúng tham số của module backend (etl/transformers). */
export function toBackendStep(step) {
  const p = step.params || {};
  switch (step.type) {
    case "rename_columns":
      return {
        type: step.type,
        params: {
          mapping: Object.fromEntries(p.mapping.map((m) => [m.from, m.to])),
        },
      };
    case "cast_types": {
      const params = {
        columns: Object.fromEntries(p.columns.map((c) => [c.column, c.type])),
        errors: p.errors || "raise",
      };
      const dec = p.columns.filter((c) => c.decimalComma).map((c) => c.column);
      const day = p.columns.filter((c) => c.dayFirst).map((c) => c.column);
      if (dec.length) params.decimal_comma_columns = dec;
      if (day.length) params.day_first_columns = day;
      if (p.nullTokens?.length) params.na_values = p.nullTokens;
      return { type: step.type, params };
    }
    case "drop_duplicates": {
      const params = { keep: p.keep === "none" ? false : p.keep || "first" };
      if (p.columns?.length) params.subset = p.columns;
      return { type: step.type, params };
    }
    case "handle_nulls": {
      const params = {};
      if (p.fillStat?.length)
        params.fill_stat = Object.fromEntries(
          p.fillStat.map((x) => [x.column, x.stat]),
        );
      if (p.fill?.length)
        params.fill = Object.fromEntries(
          p.fill.map((x) => [x.column, x.value]),
        );
      if (p.dropColumns?.length) {
        params.drop_subset = p.dropColumns;
        params.drop_how = p.dropHow || "any";
      }
      return { type: step.type, params };
    }
    case "normalize_values":
      return {
        type: step.type,
        params: {
          strip_whitespace: true,
          na_values: p.nullTokens || [],
          drop_empty_columns: p.dropColumns || [],
        },
      };
    default:
      return { type: step.type, params: p };
  }
}

/**
 * Cấu hình làm sạch gửi cho máy chủ xử lý:
 * - steps: các bước theo đúng hợp đồng module của backend. Bước đầu tiên luôn là cast_types
 *   (nhận diện kiểu dữ liệu), sau đó mới tới normalize_values, rename_columns, drop_duplicates...
 * - prepare: giữ lại để tương thích cấu hình cũ, hiện luôn null
 */
export function cleaningSpec(steps) {
  return {
    mode: "auto",
    prepare: null,
    steps: steps.map(toBackendStep),
  };
}

/** Gọi backend chạy các bước bằng module trong etl/transformers (xem etl/api.py). */
async function runOnBackend(table, steps) {
  let res;
  try {
    res = await fetch("/api/transform", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ table, steps: steps.map(toBackendStep) }),
    });
  } catch {
    throw new Error(
      "Không kết nối được máy chủ xử lý. Hãy chạy: uvicorn etl.api:app --port 8000",
    );
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status >= 500 && !body.detail)
      throw new Error(
        "Không kết nối được máy chủ xử lý. Hãy chạy: uvicorn etl.api:app --port 8000",
      );
    const detail = Array.isArray(body.detail)
      ? body.detail.map((d) => d.msg).join("; ")
      : body.detail;
    throw new Error(detail || `Máy chủ báo lỗi ${res.status}`);
  }
  return body.table;
}

const memo = new WeakMap();

/** Lập kế hoạch từng giai đoạn trên dữ liệu hiện tại, rồi để backend thực hiện. Trả về Promise. */
export function autoClean(input) {
  if (!memo.has(input)) {
    const p = runAutoClean(input);
    memo.set(input, p);
    // lỗi (vd. máy chủ chưa chạy) không giữ lại, để lần sau gọi lại
    p.then((r) => r.error && memo.delete(input), () => memo.delete(input));
  }
  return memo.get(input);
}

async function runAutoClean(input) {
  let cur = input;
  const stages = [];
  const steps = [];
  for (const st of STAGES) {
    const rowsIn = cur.rows.length;
    const p = st.plan(cur);
    const list = p.steps || (p.step ? [p.step] : []);
    try {
      if (list.length) cur = await runOnBackend(cur, list);
    } catch (e) {
      const error = e.message;
      stages.push({
        key: st.key,
        title: st.title,
        icon: st.icon,
        lines: p.lines,
        steps: list,
        rowsIn,
        error,
      });
      return { stages, steps, output: null, error };
    }
    steps.push(...list);
    stages.push({
      key: st.key,
      title: st.title,
      icon: st.icon,
      lines: p.lines,
      steps: list,
      rowsIn,
      rowsOut: cur.rows.length,
      table: cur,
      highlight: p.highlight || [],
    });
  }
  return { stages, steps, output: cur, error: null };
}
