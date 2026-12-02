const LINE =
  /^(\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:[,.]\d+)?) +(\w+) +([\w.]+): (.*)$/;

const ROWS = String.raw`(\d+) d\S{1,8}ng`;
const RE_EXTRACT = new RegExp(
  String.raw`^\[([^\]]+)\] extract <extractor:(\w+)>: ${ROWS}$`,
);
const RE_TRANSFORM = new RegExp(
  String.raw`^\[([^\]]+)\] transform <transformer:(\w+)>: ${ROWS}$`,
);
const RE_LOAD = /^\[([^\]]+)\] load -> (.+)$/;
const RE_FAIL = /^L\S{1,8}i: tenant=(\S+) pipeline=(.+)$/;

export function decodeLog(buffer) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    return new TextDecoder("windows-1252").decode(buffer);
  }
}

export function parsePyLiteral(src) {
  let i = 0;
  const ws = () => {
    while (i < src.length && /\s/.test(src[i])) i++;
  };
  const expect = (ch) => {
    ws();
    if (src[i] !== ch) throw new Error(`cần '${ch}' ở vị trí ${i}`);
    i++;
  };
  const ESC = {
    n: "\n",
    t: "\t",
    r: "\r",
    "\\": "\\",
    "'": "'",
    '"': '"',
    0: "\0",
  };

  function str() {
    const quote = src[i++];
    let out = "";
    while (i < src.length && src[i] !== quote) {
      if (src[i] === "\\") {
        const n = src[i + 1];
        i += 2;
        if (n === "x") {
          out += String.fromCharCode(parseInt(src.substr(i, 2), 16));
          i += 2;
        } else if (n === "u") {
          out += String.fromCharCode(parseInt(src.substr(i, 4), 16));
          i += 4;
        } else if (n === "U") {
          out += String.fromCodePoint(parseInt(src.substr(i, 8), 16));
          i += 8;
        } else out += ESC[n] ?? "\\" + n;
      } else out += src[i++];
    }
    i++;
    return out;
  }
  function seq(close) {
    i++;
    const a = [];
    ws();
    if (src[i] === close) {
      i++;
      return a;
    }
    for (;;) {
      a.push(value());
      ws();
      if (src[i] === ",") {
        i++;
        ws();
        if (src[i] === close) {
          i++;
          return a;
        }
        continue;
      }
      expect(close);
      return a;
    }
  }
  function value() {
    ws();
    const c = src[i];
    if (c === "{") {
      i++;
      const o = {};
      ws();
      if (src[i] === "}") {
        i++;
        return o;
      }
      for (;;) {
        const k = value();
        expect(":");
        o[k] = value();
        ws();
        if (src[i] === ",") {
          i++;
          ws();
          if (src[i] === "}") {
            i++;
            return o;
          }
          continue;
        }
        expect("}");
        return o;
      }
    }
    if (c === "[") return seq("]");
    if (c === "(") return seq(")");
    if (c === "'" || c === '"') return str();
    const m = /^(-?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?|True|False|None)/.exec(
      src.slice(i),
    );
    if (!m) throw new Error(`không đọc được giá trị ở vị trí ${i}`);
    i += m[0].length;
    return m[0] === "True"
      ? true
      : m[0] === "False"
        ? false
        : m[0] === "None"
          ? null
          : Number(m[0]);
  }
  return value();
}

const toDate = (ts) => new Date(ts.replace(" ", "T").replace(",", "."));
const diffSeconds = (a, b) =>
  a && b ? Math.max(0, Math.round((toDate(b) - toDate(a)) / 10) / 100) : null;

export function parseRunLog(text) {
  const segments = [];
  const records = [];
  const open = {};
  let traceTarget = null;
  let lines = 0;

  for (const line of String(text).split(/\r?\n/)) {
    if (!line.trim()) continue;
    lines++;
    const t = line.trim();
    if (t.startsWith("{") && /'tenant'\s*:/.test(t)) {
      try {
        records.push(parsePyLiteral(t));
      } catch {
        /* bỏ qua dòng hỏng */
      }
      traceTarget = null;
      continue;
    }
    const m = line.match(LINE);
    if (!m) {
      if (traceTarget) traceTarget.trace.push(line);
      continue;
    }
    const [, ts, level, , msg] = m;
    traceTarget = null;
    let mm;
    if ((mm = msg.match(RE_EXTRACT))) {
      const seg = {
        tenant: mm[1],
        start: ts,
        end: ts,
        status: "running",
        steps: [{ kind: "extract", name: mm[2], rows: +mm[3] }],
        trace: [],
      };
      segments.push(seg);
      open[mm[1]] = seg;
    } else if ((mm = msg.match(RE_TRANSFORM))) {
      const seg = open[mm[1]];
      if (seg) {
        seg.steps.push({ kind: "transform", name: mm[2], rows: +mm[3] });
        seg.end = ts;
      }
    } else if ((mm = msg.match(RE_LOAD))) {
      const seg = open[mm[1]];
      if (seg) {
        seg.output = mm[2].trim();
        seg.status = "ok";
        seg.end = ts;
        delete open[mm[1]];
      }
    } else if ((mm = msg.match(RE_FAIL))) {
      let seg = open[mm[1]];
      if (!seg) {
        seg = { tenant: mm[1], start: ts, end: ts, steps: [], trace: [] };
        segments.push(seg);
      }
      seg.status = "failed";
      seg.pipeline = mm[2].trim();
      seg.end = ts;
      seg.level = level;
      delete open[mm[1]];
      traceTarget = seg;
    }
  }

  const runs = [];
  if (records.length) {
    const used = new Set();
    for (const r of records) {
      const idx = segments.findIndex(
        (s, i) =>
          !used.has(i) &&
          s.tenant === r.tenant &&
          (r.status === "ok"
            ? s.output === r.output
            : s.status === "failed" &&
              (!s.pipeline || s.pipeline === r.pipeline)),
      );
      const s = idx >= 0 ? segments[idx] : null;
      if (s) used.add(idx);
      runs.push({
        tenant: r.tenant,
        pipeline: r.pipeline,
        status: r.status,
        output: r.output || null,
        error: r.error || null,
        seconds: r.seconds ?? diffSeconds(s?.start, s?.end),
        start: s?.start || null,
        steps: s?.steps || [],
        trace: s?.trace || [],
      });
    }
  } else {
    for (const s of segments) {
      const last = s.trace.filter((l) => l.trim()).pop();
      runs.push({
        tenant: s.tenant,
        pipeline: s.pipeline || null,
        status: s.status === "running" ? "unknown" : s.status,
        output: s.output || null,
        error: s.status === "failed" ? (last || "").trim() || null : null,
        seconds: diffSeconds(s.start, s.end),
        start: s.start,
        steps: s.steps,
        trace: s.trace,
      });
    }
  }
  return {
    runs,
    stats: { lines, records: records.length, segments: segments.length },
  };
}
