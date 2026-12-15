/**
 * Hiển thị và xuất dữ liệu. Việc làm sạch chạy ở backend (etl/api.py, etl/transformers).
 * Bảng: { columns: [{ name, type }], rows: [{ [cột]: giá trị }] }
 * Kiểu cột: int | float | string | bool | datetime | date. Ngày giờ lưu dạng mili-giây UTC.
 */

export const TYPE_LABEL = {
  int: "Số nguyên",
  float: "Số thực",
  string: "Văn bản",
  bool: "Đúng/Sai",
  datetime: "Ngày giờ",
  date: "Ngày",
};

export const isNull = (v) =>
  v === null || v === undefined || (typeof v === "number" && Number.isNaN(v));
const TIME = new Set(["datetime", "date"]);

// ---------- hiển thị ----------
const z = (n) => String(n).padStart(2, "0");
function fmtDate(ms, withTime) {
  const d = new Date(ms);
  const date = `${d.getUTCFullYear()}-${z(d.getUTCMonth() + 1)}-${z(d.getUTCDate())}`;
  return withTime
    ? `${date} ${z(d.getUTCHours())}:${z(d.getUTCMinutes())}:${z(d.getUTCSeconds())}`
    : date;
}

/** Định dạng giá trị để hiển thị / ghi tệp. */
export function formatValue(v, type, ctx = {}) {
  if (isNull(v)) return "";
  if (type === "float" && typeof v === "number")
    return Number.isInteger(v) ? v.toFixed(1) : String(v);
  if (type === "bool") return v ? "True" : "False";
  if (TIME.has(type) && typeof v === "number")
    return fmtDate(v, type === "datetime" && ctx.withTime !== false);
  return String(v);
}

/** Cột ngày giờ mà mọi giá trị đều lúc 00:00:00 thì chỉ ghi phần ngày. */
export function timeContext(table) {
  const out = {};
  for (const c of table.columns) {
    if (c.type === "datetime")
      out[c.name] = {
        withTime: table.rows.some(
          (r) => !isNull(r[c.name]) && r[c.name] % 86400000 !== 0,
        ),
      };
  }
  return out;
}

/** Thống kê nhanh từng cột: số ô trống, số giá trị khác nhau. */
export function profile(table) {
  return table.columns.map((c) => {
    let nulls = 0;
    const distinct = new Set();
    for (const r of table.rows) {
      const v = r[c.name];
      if (isNull(v)) nulls++;
      else if (distinct.size < 10000) distinct.add(v);
    }
    return { ...c, nulls, distinct: distinct.size };
  });
}

// ---------- xuất tệp ----------
export function toCsv(table, { sep = ",", bom = false } = {}) {
  const ctx = timeContext(table);
  const q = (s) =>
    /["\r\n]/.test(s) || s.includes(sep) ? `"${s.replace(/"/g, '""')}"` : s;
  const lines = [table.columns.map((c) => q(c.name)).join(sep)];
  for (const r of table.rows)
    lines.push(
      table.columns
        .map((c) => q(formatValue(r[c.name], c.type, ctx[c.name])))
        .join(sep),
    );
  return (bom ? "\uFEFF" : "") + lines.join("\r\n") + "\r\n";
}

function jsonValue(v, type, ctx) {
  if (isNull(v)) return null;
  if (TIME.has(type)) return formatValue(v, type, ctx);
  return v;
}

export function toJson(table, lines = false) {
  const ctx = timeContext(table);
  const recs = table.rows.map((r) =>
    Object.fromEntries(
      table.columns.map((c) => [
        c.name,
        jsonValue(r[c.name], c.type, ctx[c.name]),
      ]),
    ),
  );
  return lines
    ? recs.map((x) => JSON.stringify(x)).join("\n") + "\n"
    : JSON.stringify(recs, null, 2) + "\n";
}
