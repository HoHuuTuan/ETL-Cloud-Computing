// Gọi API đăng nhập / đăng ký (etl/auth/routes.py). Không kiểm tra gì ở đây:
// mọi xử lý nằm ở backend, frontend chỉ gửi dữ liệu và hiển thị `detail` backend trả về.
const KEY = "etl.auth.token";
const SERVER_DOWN =
  "Không kết nối được máy chủ. Hãy chạy: uvicorn etl.api:app --port 8000";

const getToken = () => localStorage.getItem(KEY);

export function authHeader() {
  const t = getToken();
  return t ? { Authorization: `Bearer ${t}` } : {};
}

async function call(path, { method = "GET", body } = {}) {
  let res;
  try {
    res = await fetch(path, {
      method,
      headers: { "Content-Type": "application/json", ...authHeader() },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error(SERVER_DOWN);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.detail || SERVER_DOWN);
    err.status = res.status;
    throw err;
  }
  return data;
}

export async function login(fields) {
  const data = await call("/api/auth/login", { method: "POST", body: fields });
  localStorage.setItem(KEY, data.access_token);
  return data.user;
}

/** Ask the browser's password manager to save credentials; never store the password in app storage. */
export async function saveBrowserCredential(form) {
  const Credential = window.PasswordCredential;
  if (!Credential || !navigator.credentials?.store) return false;
  await navigator.credentials.store(new Credential(form));
  return true;
}

export async function register(fields) {
  const data = await call("/api/auth/register", {
    method: "POST",
    body: fields,
  });
  localStorage.setItem(KEY, data.access_token);
  return data.user;
}

export async function fetchMe() {
  if (!getToken()) return null;
  try {
    return await call("/api/auth/me");
  } catch (err) {
    if (err.status === 401) localStorage.removeItem(KEY);
    if (err.status) return null;
    throw err; // không kết nối được máy chủ
  }
}

export async function logout() {
  await call("/api/auth/logout", { method: "POST" }).catch(() => {});
  localStorage.removeItem(KEY);
}
