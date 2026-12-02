import { validateConfig, stepsOf } from "./contract";
import { lintConfig } from "./lint";
import { envRefs, implicitEnv } from "./render";
import { stableStringify } from "./util";

export function analyzePipeline(p) {
  const errors = p.parseError
    ? [{ path: "(tệp)", field: null, message: p.parseError }]
    : validateConfig(p.config);
  return {
    errors,
    warnings: lintConfig(p.config),
    envRefs: envRefs(p.config),
    implicitEnv: implicitEnv(p.config),
    modified: p.repo
      ? stableStringify(p.repo) !== stableStringify(p.config)
      : false,
    isNew: !p.repo,
    modules: stepsOf(p.config).map((s) => ({
      kind: s.kind,
      name: s.step?.type,
      path: s.path,
    })),
  };
}

export function workspaceIssues(state, analysis, envIssues) {
  const items = [];
  const files = new Set(state.pipelines.map((p) => p.file));
  for (const p of state.pipelines) {
    const a = analysis[p.id];
    if (!a) continue;
    if (a.errors.length)
      items.push({
        level: "error",
        text: `${p.file}: ${a.errors.length} lỗi cấu hình`,
        to: `/pipelines/${p.id}`,
      });
    const w = a.warnings.filter((x) => x.level === "warning").length;
    if (w)
      items.push({
        level: "warning",
        text: `${p.file}: ${w} cảnh báo`,
        to: `/pipelines/${p.id}`,
      });
    if (a.modified || a.isNew) {
      items.push({
        level: "info",
        text: `${p.file}: ${a.isNew ? "mới tạo, chưa có trong repo" : "đã sửa, khác bản trong repo"} — tải YAML để CLI dùng được.`,
        to: `/pipelines/${p.id}`,
      });
    }
  }
  for (const t of state.tenants) {
    if (!t.pipelines.length)
      items.push({
        level: "warning",
        text: `Tenant ${t.id} chưa có pipeline nào.`,
        to: "/tenants",
      });
    for (const f of t.pipelines) {
      if (!files.has(f))
        items.push({
          level: "error",
          text: `Tenant ${t.id} tham chiếu ${f} — tệp không tồn tại.`,
          to: "/tenants",
        });
    }
  }
  const assigned = new Set(state.tenants.flatMap((t) => t.pipelines));
  for (const p of state.pipelines) {
    if (!assigned.has(p.file))
      items.push({
        level: "info",
        text: `${p.file} chưa được gán cho tenant nào (run-all sẽ bỏ qua).`,
        to: "/tenants",
      });
  }
  const defined = new Set(
    state.env.filter((e) => e.value !== "").map((e) => e.key),
  );
  const missing = new Set();
  for (const p of state.pipelines) {
    for (const r of analysis[p.id]?.envRefs || [])
      if (!r.hasDefault && !defined.has(r.name)) missing.add(r.name);
    for (const k of analysis[p.id]?.implicitEnv || [])
      if (k !== "MINIO_SECURE" && !defined.has(k)) missing.add(k);
  }
  for (const k of missing)
    items.push({
      level: "error",
      text: `Biến môi trường ${k} được dùng nhưng chưa khai báo.`,
      to: "/environment",
    });
  for (const e of envIssues)
    items.push({ level: e.level, text: e.message, to: "/environment" });
  const order = { error: 0, warning: 1, info: 2 };
  return items.sort((a, b) => order[a.level] - order[b.level]);
}
