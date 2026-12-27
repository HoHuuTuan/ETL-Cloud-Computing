import { useLayoutEffect, useRef, useState } from "react";
import { cx } from "../lib/util";

const PAGE = 50;
export const TYPE_LABEL = {
  int: "Số nguyên",
  float: "Số thực",
  string: "Văn bản",
  bool: "Đúng/Sai",
  datetime: "Ngày giờ",
  date: "Ngày",
};
const TYPE_SHORT = {
  int: "123",
  float: "1.2",
  string: "Abc",
  bool: "T/F",
  datetime: "Giờ",
  date: "Ngày",
};
const FLOAT_FORMAT = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 3 });

export default function DataTable({
  table,
  highlight = [],
  maxHeight,
  visibleRows,
}) {
  const [page, setPage] = useState(0);
  const scrollRef = useRef();
  const [fitHeight, setFitHeight] = useState(null);
  const pages = Math.max(1, Math.ceil(table.rows.length / PAGE));
  const p = Math.min(page, pages - 1);
  const rows = table.rows.slice(p * PAGE, p * PAGE + PAGE);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!visibleRows || !el) return;
    const head = el.querySelector("thead")?.offsetHeight || 0;
    const body = [...el.querySelectorAll("tbody tr")]
      .slice(0, visibleRows)
      .reduce((a, tr) => a + tr.offsetHeight, 0);
    const scrollbar = el.offsetHeight - el.clientHeight; // thanh cuộn ngang (nếu có)
    setFitHeight(head + body + scrollbar);
  }, [visibleRows, table, p]);

  if (!table.columns.length)
    return <div className="table-empty">Không có cột nào.</div>;
  return (
    <div className="data-table">
      <div
        className="data-scroll"
        ref={scrollRef}
        style={
          visibleRows
            ? fitHeight
              ? { maxHeight: fitHeight, flex: "none" }
              : undefined
            : maxHeight
              ? { maxHeight }
              : undefined
        }
      >
        <table>
          <thead>
            <tr>
              <th className="rownum">#</th>
              {table.columns.map((c) => (
                <th
                  key={c.name}
                  className={cx(highlight.includes(c.name) && "hl")}
                  title={`${TYPE_LABEL[c.type]} · ${c.nulls} ô trống · ${c.distinct} giá trị khác nhau`}
                >
                  <div className="th-name">{c.name}</div>
                  <div className="th-meta">
                    <span className={`type-tag type-${c.type}`}>
                      {TYPE_SHORT[c.type]}
                    </span>
                    {c.nulls > 0 && (
                      <span className="nulls">{c.nulls} trống</span>
                    )}
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td className="rownum">{p * PAGE + i + 1}</td>
                {table.columns.map((c) => {
                  const v = r[c.name];
                  const empty = v === null || v === undefined;
                  return (
                    <td
                      key={c.name}
                      className={cx(
                        empty && "null",
                        (c.type === "int" || c.type === "float") && "num",
                        highlight.includes(c.name) && "hl",
                      )}
                    >
                      {empty ? "trống" : c.type === "float" && Number.isFinite(Number(v)) ? FLOAT_FORMAT.format(Number(v)) : String(v)}
                    </td>
                  );
                })}
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td className="rownum" />
                <td colSpan={table.columns.length} className="no-rows">
                  Không còn dòng nào.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="data-foot">
        <span>
          {table.rows.length.toLocaleString("vi-VN")} dòng ·{" "}
          {table.columns.length} cột
        </span>
        {pages > 1 && (
          <div className="pager">
            <button
              type="button"
              disabled={p === 0}
              onClick={() => setPage(p - 1)}
            >
              Trước
            </button>
            <span>
              Trang {p + 1} / {pages}
            </span>
            <button
              type="button"
              disabled={p >= pages - 1}
              onClick={() => setPage(p + 1)}
            >
              Sau
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
