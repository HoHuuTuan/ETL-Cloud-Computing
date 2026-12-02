const q = (s) => (/^[A-Za-z0-9_./:=-]+$/.test(s) ? s : `"${s}"`);

export const SHELLS = { bash: "Bash / Git Bash", powershell: "PowerShell" };

export function activateVenv(shell) {
  return shell === "powershell"
    ? ".venv\\Scripts\\Activate.ps1"
    : "source .venv/bin/activate";
}

export function loadEnvCmd(shell) {
  if (shell === "powershell") {
    return "Get-Content .env | Where-Object { $_ -match '^[A-Za-z_][A-Za-z0-9_]*=' } | ForEach-Object { $k, $v = $_ -split '=', 2; Set-Item \"env:$k\" $v }";
  }
  return "set -a; source .env; set +a";
}

export function utf8Cmd(shell) {
  return shell === "powershell"
    ? '$env:PYTHONUTF8 = "1"'
    : "export PYTHONUTF8=1   # cần trên Windows (Git Bash), vô hại trên Linux";
}

export const listCmd = () => "python -m etl.cli list";
export const validateCmd = (file) => `python -m etl.cli validate ${q(file)}`;
export const seedCmd = () => "python -m etl.devtools.seed";
export const genContractCmd = () => "python -m etl.devtools.gen_contract";
export const showCmd = (uri) => `python -m etl.devtools.show ${q(uri)}`;

export function runCmd({ file, tenant, date, runId }) {
  let s = `python -m etl.cli run ${q(file)} --tenant ${q(tenant)}`;
  if (date) s += ` --date ${date}`;
  if (runId) s += ` --run-id ${q(runId)}`;
  return s;
}

export function runAllCmd({ tenantsFile = "tenants.yaml", date }) {
  return `python -m etl.cli run-all ${q(tenantsFile)}${date ? ` --date ${date}` : ""}`;
}

/** Dòng crontab theo đúng mẫu trong HUONG_DAN.md (Bước 4.2). */
export function cronLine({
  time = "02:00",
  dir = "/duong/dan/etl_platform",
  tenantsFile = "tenants.yaml",
}) {
  const [h, m] = time.split(":").map((x) => String(Number(x)));
  return `${m} ${h} * * * cd ${dir} && . .venv/bin/activate && set -a && . ./.env && set +a && python -m etl.cli run-all ${tenantsFile} >> logs/etl.log 2>&1`;
}

/** Windows: nội dung run_etl.ps1 và lệnh đăng ký Task Scheduler gọi script đó. */
export function windowsSchedule({
  time = "02:00",
  dir = "C:\\etl_platform",
  tenantsFile = "tenants.yaml",
}) {
  const ps1 = [
    `Set-Location '${dir}'`,
    ".venv\\Scripts\\Activate.ps1",
    loadEnvCmd("powershell"),
    utf8Cmd("powershell"),
    `python -m etl.cli run-all ${tenantsFile} *>> logs\\etl.log`,
  ].join("\n");
  const task = `schtasks /Create /TN "ETL run-all" /SC DAILY /ST ${time} /TR "powershell -NoProfile -ExecutionPolicy Bypass -File ${dir}\\run_etl.ps1"`;
  return { ps1, task };
}

export function script(lines) {
  return lines
    .filter((l) => l !== null && l !== undefined && l !== false)
    .join("\n");
}
