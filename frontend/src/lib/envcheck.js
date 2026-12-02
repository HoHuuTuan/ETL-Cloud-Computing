import { composeServices } from "./repo";

const DB = {
  postgresql: { service: "postgres", port: "5432" },
  postgres: { service: "postgres", port: "5432" },
  mysql: { service: "mysql", port: "3306" },
};

function hostPortFor(serviceName, containerPort) {
  const svc = composeServices.find((s) => s.name === serviceName);
  if (!svc) return null;
  for (const p of svc.ports) {
    const parts = p.replace(/\/(tcp|udp)$/, "").split(":");
    const container = parts[parts.length - 1];
    const host = parts.length >= 2 ? parts[parts.length - 2] : container;
    if (container === containerPort) return { host, mapping: p };
  }
  return null;
}

const isLocal = (h) => ["localhost", "127.0.0.1", "0.0.0.0", "::1"].includes(h);

export function checkEnvAgainstCompose(env) {
  const get = (k) => env.find((e) => e.key === k)?.value;
  const issues = [];

  const url = get("SOURCE_DB_URL");
  const m =
    url && url.match(/^(\w+)(?:\+\w+)?:\/\/(?:[^@/]*@)?([^:/?]+)(?::(\d+))?/);
  if (m && DB[m[1]] && isLocal(m[2])) {
    const { service, port } = DB[m[1]];
    const used = m[3] || port;
    const hp = hostPortFor(service, port);
    if (hp && hp.host !== used) {
      issues.push({
        key: "SOURCE_DB_URL",
        level: "warning",
        message: `SOURCE_DB_URL dùng cổng ${used}, nhưng docker-compose.yml mở ${service} ra cổng ${hp.host} ("${hp.mapping}"). Đổi URL sang cổng ${hp.host} hoặc sửa phần ports.`,
      });
    }
  }

  const ep = get("MINIO_ENDPOINT");
  const em = ep && ep.match(/^([^:]+):(\d+)$/);
  if (em && isLocal(em[1])) {
    const hp = hostPortFor("minio", "9000");
    if (hp && hp.host !== em[2]) {
      issues.push({
        key: "MINIO_ENDPOINT",
        level: "warning",
        message: `MINIO_ENDPOINT dùng cổng ${em[2]}, nhưng docker-compose.yml mở MinIO API ra cổng ${hp.host}.`,
      });
    }
  }

  const secure = get("MINIO_SECURE");
  if (
    secure !== undefined &&
    !["true", "false", ""].includes(secure.toLowerCase())
  ) {
    issues.push({
      key: "MINIO_SECURE",
      level: "warning",
      message: 'MINIO_SECURE chỉ nhận "true" hoặc "false".',
    });
  }
  return issues;
}

export const isSecretKey = (k) =>
  /(KEY|SECRET|PASS|TOKEN)/i.test(k) || /_URL$/i.test(k);
