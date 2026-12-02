import { stepsOf } from "./contract";

const hasEnv = (s) => typeof s === "string" && s.includes("${");

export function lintConfig(cfg) {
  const out = [];
  const add = (path, level, message) => out.push({ path, level, message });
  if (!cfg || typeof cfg !== "object") return out;

  for (const { path, step } of stepsOf(cfg)) {
    const p = step?.params || {};
    switch (step?.type) {
      case "sql":
        if (typeof p.query === "string" && !/:tenant_id\b/.test(p.query)) {
          add(
            `${path}/params/query`,
            "warning",
            "Câu truy vấn không dùng :tenant_id — dữ liệu sẽ không được cách ly theo tenant.",
          );
        }
        if (typeof p.query === "string" && /;\s*\S/.test(p.query)) {
          add(
            `${path}/params/query`,
            "warning",
            "Câu truy vấn chứa nhiều lệnh (dấu ;). Chỉ nên có một câu SELECT.",
          );
        }
        if (
          typeof p.url === "string" &&
          /:\/\/[^/@]*:[^/@]+@/.test(p.url) &&
          !hasEnv(p.url)
        ) {
          add(
            `${path}/params/url`,
            "warning",
            "Mật khẩu ghi thẳng trong URL. Dùng ${SOURCE_DB_URL} để bí mật nằm ngoài tệp cấu hình.",
          );
        }
        break;
      case "csv":
      case "json":
        if (typeof p.path === "string" && !p.path.includes("{{tenant_id}}")) {
          add(
            `${path}/params/path`,
            "info",
            "Đường dẫn không chứa {{tenant_id}} — mọi tenant sẽ đọc cùng một tệp.",
          );
        }
        break;
      case "minio":
        if (
          typeof p.object_name === "string" &&
          !p.object_name.includes("{{tenant_id}}")
        ) {
          add(
            `${path}/params/object_name`,
            "info",
            "object_name không chứa {{tenant_id}} — mọi tenant sẽ đọc cùng một object.",
          );
        }
        break;
      default:
    }
    for (const k of ["access_key", "secret_key"]) {
      if (typeof p[k] === "string" && p[k] && !hasEnv(p[k])) {
        add(
          `${path}/params/${k}`,
          "warning",
          `${k} ghi thẳng trong cấu hình. Nên dùng \${MINIO_${k.toUpperCase()}}.`,
        );
      }
    }
  }

  const transforms = Array.isArray(cfg.transform) ? cfg.transform : [];
  const aggIdx = transforms.findIndex((t) => t?.type === "aggregate");
  if (aggIdx >= 0) {
    transforms.slice(aggIdx + 1).forEach((t, j) => {
      if (t?.type === "drop_duplicates" || t?.type === "filter_rows") {
        add(
          `transform/${aggIdx + 1 + j}`,
          "info",
          `Bước ${t.type} đứng sau aggregate — chỉ còn các cột kết quả của aggregate.`,
        );
      }
    });
  }
  if (!cfg.name) add("name", "info", "Pipeline chưa có tên hiển thị (name).");
  return out;
}
