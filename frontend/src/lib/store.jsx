import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useState,
} from "react";
import { clone, uid } from "./util";
import { deleteBlob, getBlob } from "./filestore";
import { parseFile } from "./parse";
import { isExcel, parseExcel } from "./excel";

const KEY = "etl-studio.v3";

const defaultDb = () => ({
  engine: "postgresql",
  host: "localhost",
  port: "5432",
  database: "",
  user: "",
  password: "",
  ssl: false,
  mode: "table",
  table: "",
  query: "",
});

export function newFlow(name = "Luồng mới") {
  return {
    id: uid("f"),
    name,
    source: { kind: "file", datasetId: null, db: defaultDb() },
    steps: [],
    output: {
      kind: "file",
      file: { format: "csv", name: "" },
      db: { ...defaultDb(), mode: "append", table: "" },
    },
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

/** Luồng lưu từ bản cũ có thể còn dùng lưu trữ đối tượng (đã bỏ): chuyển về tệp. */
function dropStorage(flow) {
  const clean = ({ storage, ...rest }) => ({
    ...rest,
    kind: rest.kind === "storage" ? "file" : rest.kind,
  });
  return { ...flow, source: clean(flow.source), output: clean(flow.output) };
}

function initial() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    if (s && Array.isArray(s.flows) && s.flows.length)
      return { ...s, flows: s.flows.map(dropStorage) };
  } catch {
    /* bỏ qua */
  }
  const f = newFlow();
  return { flows: [f], currentId: f.id, datasets: [] };
}

/** Không lưu mật khẩu / khoá bí mật xuống trình duyệt. */
function sanitize(state) {
  const s = clone(state);
  for (const f of s.flows) {
    f.source.db.password = "";
    f.output.db.password = "";
  }
  return s;
}

function reducer(s, a) {
  switch (a.type) {
    case "flow/add":
      return { ...s, flows: [...s.flows, a.flow], currentId: a.flow.id };
    case "flow/select":
      return { ...s, currentId: a.id };
    case "flow/update":
      return {
        ...s,
        flows: s.flows.map((f) =>
          f.id === a.flow.id
            ? { ...a.flow, updatedAt: new Date().toISOString() }
            : f,
        ),
      };
    case "flow/delete": {
      const flows = s.flows.filter((f) => f.id !== a.id);
      if (!flows.length) flows.push(newFlow());
      return {
        ...s,
        flows,
        currentId: s.currentId === a.id ? flows[0].id : s.currentId,
      };
    }
    case "dataset/add":
      return { ...s, datasets: [...s.datasets, a.dataset] };
    case "dataset/update":
      return {
        ...s,
        datasets: s.datasets.map((d) =>
          d.id === a.dataset.id ? a.dataset : d,
        ),
      };
    case "dataset/delete":
      return {
        ...s,
        datasets: s.datasets.filter((d) => d.id !== a.id),
        flows: s.flows.map((f) =>
          f.source.datasetId === a.id
            ? { ...f, source: { ...f.source, datasetId: null } }
            : f,
        ),
      };
    default:
      return s;
  }
}

const Ctx = createContext(null);

export function StoreProvider({ children }) {
  const [state, dispatch] = useReducer(reducer, undefined, initial);
  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(sanitize(state)));
    } catch {
      /* đầy bộ nhớ */
    }
  }, [state]);
  const value = useMemo(() => ({ state, dispatch }), [state]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useStore() {
  return useContext(Ctx);
}

/** [flow, update(mutator)] cho luồng đang mở. */
export function useFlow() {
  const { state, dispatch } = useStore();
  const flow =
    state.flows.find((f) => f.id === state.currentId) || state.flows[0];
  const update = (mutate) => {
    const next = clone(flow);
    mutate(next);
    dispatch({ type: "flow/update", flow: next });
  };
  return [flow, update];
}

export async function removeDataset(dispatch, id) {
  await deleteBlob(id).catch(() => {});
  dispatch({ type: "dataset/delete", id });
}

// ---------- nạp & đọc dữ liệu ----------
const cache = new Map();

async function loadTable(ds) {
  const key = `${ds.id}|${JSON.stringify(ds.options || {})}`;
  if (cache.has(key)) return cache.get(key);
  const p = (async () => {
    const blob = await getBlob(ds.id);
    if (!blob)
      throw new Error(
        "Không còn nội dung tệp trong trình duyệt. Hãy nhập lại tệp.",
      );
    const buf = await blob.arrayBuffer();
    return isExcel(buf)
      ? parseExcel(buf, ds.options)
      : parseFile(buf, ds.name, ds.options);
  })();
  cache.set(key, p);
  p.catch(() => cache.delete(key));
  return p;
}

/** Đọc nhiều bộ dữ liệu: { [id]: { status, table, error, format, sep } } */
export function useTables(ids) {
  const { state } = useStore();
  const list = ids
    .filter(Boolean)
    .map((id) => state.datasets.find((d) => d.id === id))
    .filter(Boolean);
  const sig = list
    .map((d) => `${d.id}|${JSON.stringify(d.options || {})}`)
    .join(";");
  const [res, setRes] = useState({});
  useEffect(() => {
    let alive = true;
    setRes((r) =>
      Object.fromEntries(
        list.map((d) => [
          d.id,
          r[d.id]?.sig === sig ? r[d.id] : { status: "loading" },
        ]),
      ),
    );
    list.forEach((d) => {
      loadTable(d).then(
        (out) =>
          alive &&
          setRes((r) => ({ ...r, [d.id]: { status: "ready", sig, ...out } })),
        (e) =>
          alive &&
          setRes((r) => ({
            ...r,
            [d.id]: { status: "error", sig, error: e.message },
          })),
      );
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);
  return res;
}
/** Gửi bảng lên backend (POST /api/transform), nhận về các bước đã chạy và bảng đã làm sạch. */
const cleaned = new WeakMap();
function cleanTable(table) {
  if (!cleaned.has(table)) {
    cleaned.set(
      table,
      requestClean(table).catch((e) => {
        cleaned.delete(table);
        return { steps: [], output: null, error: e.message };
      }),
    );
  }
  return cleaned.get(table);
}
/** Gọi POST /api/transform: backend chạy một module trong etl/transformers, trả về bảng mới. */
async function callTransform(table, step) {
  const offline =
    "Không kết nối được máy chủ xử lý. Hãy chạy: uvicorn etl.api:app --port 8000";
  const res = await fetch("/api/transform", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ table, steps: [step] }),
  }).catch(() => {
    throw new Error(offline);
  });
  const body = await res.json().catch(() => null);
  if (res.ok && body) return body.table;
  throw new Error(
    typeof body?.detail === "string"
      ? body.detail
      : body
        ? `Máy chủ báo lỗi ${res.status}`
        : offline,
  );
}

async function requestClean(input) {
  const ID_COLUMNS = ["Mã KH", "Ma_KH", "ma_kh"];
  let table = input;
  const steps = [];
  const run = async (type, params) => {
    const step = { type, params };
    table = await callTransform(table, step);
    steps.push(step);
  };
  const columnNames = () => table.columns.map((c) => c.name);

  await run("normalize_values", {
    na_values: NA_VALUES,
    drop_empty_columns: columnNames(),
  });
  // Chỉ gửi các cột đang có trong bảng, không có cột nào thì bỏ qua bước này
  const names = columnNames();
  const mapping = {};
  for (const [to, olds] of Object.entries(COLUMN_NAMES)) {
    const from = olds.find((name) => names.includes(name));
    if (from && !names.includes(to)) mapping[from] = to;
  }
  if (Object.keys(mapping).length) await run("rename_columns", { mapping });

  await run("drop_duplicates", {
    subset: columnNames().filter((name) => !ID_COLUMNS.includes(name)),
    keep: "first",
  });

  // Gọi riêng từng cột: cột nào có giá trị không đổi được thì giữ nguyên dạng chữ, không mất dữ liệu
  for (const [name, type] of Object.entries(COLUMN_TYPES)) {
    if (!columnNames().includes(name)) continue;
    const params = { columns: { [name]: type } };
    if (type === "date") params.day_first_columns = [name];
    await run("cast_types", params).catch(() => {});
  }

  await run("handle_nulls", { drop_subset: columnNames(), drop_how: "all" });
  return { steps, output: table, error: null };
}

/** Dữ liệu nguồn + kết quả làm sạch tự động của luồng. */
export function usePipeline(flow) {
  const srcId = flow.source.kind === "file" ? flow.source.datasetId : null;
  const tables = useTables([srcId]);
  const source = srcId
    ? tables[srcId] || { status: "loading" }
    : { status: flow.source.kind === "file" ? "empty" : "remote" };
  const [run, setRun] = useState(null);
  useEffect(() => {
    if (source.status !== "ready") {
      setRun(null);
      return undefined;
    }
    let alive = true;
    setRun({ loading: true, steps: [], output: null, error: null });
    cleanTable(source.table).then((r) => alive && setRun(r));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source.status, source.table]);
  return { source, run, tables };
}
