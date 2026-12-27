import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Field } from "../components/inputs";
import { Notice } from "../components/ui";
import { login, saveBrowserCredential } from "../lib/auth";
import Icon from "../components/Icon";

export default function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function onSubmit(e) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const formElement = e.currentTarget;
    setError("");
    setLoading(true);
    try {
      // gửi nguyên dữ liệu form, backend tự kiểm tra và trả thông báo lỗi
      await login({
        email: form.get("email"),
        password: form.get("password"),
      });
      if (form.get("savePassword") === "on") {
        // Lưu qua password manager của trình duyệt, không đưa mật khẩu vào localStorage.
        try { await saveBrowserCredential(formElement); } catch { /* không cản trở đăng nhập nếu browser từ chối */ }
      }
      // quay lại trang đang định mở trước khi bị chuyển sang đăng nhập (nếu có)
      navigate(location.state?.from || "/nguon", { replace: true });
    } catch (err) {
      setError(err.message);
      setLoading(false);
    }
  }

  return (
    <div className="auth-page">
      <div className="auth-card">
        <div className="auth-brand"><span className="auth-logo"><Icon name="layers" size={19} strokeWidth={2} /></span><span>ETL Studio</span></div>
        <h1 className="auth-title">Chào mừng trở lại</h1>
        <p className="auth-subtitle">Đăng nhập để tiếp tục làm việc với dữ liệu của bạn.</p>

        {error && <Notice tone="error" title={error} />}

        <form className="auth-form" id="login-form" onSubmit={onSubmit} noValidate>
          <Field label="Email">
            <input
              className="input"
              type="email"
              name="email"
              placeholder="ban@congty.com"
              autoComplete="username"
            />
          </Field>

          <Field label="Mật khẩu">
            <input
              className="input"
              type="password"
              name="password"
              placeholder="••••••••"
              autoComplete="current-password"
            />
          </Field>

          <div className="auth-options">
            <label className="check auth-check">
              <input type="checkbox" name="savePassword" />
              <span>Lưu mật khẩu trên trình duyệt</span>
            </label>
            <a href="#" className="auth-link">
              Quên mật khẩu?
            </a>
          </div>

          <button type="submit" className="btn btn-primary auth-submit" disabled={loading}>
            {loading ? "Đang đăng nhập…" : "Đăng nhập"}
          </button>
        </form>

        <p className="auth-foot">
          Chưa có tài khoản?{" "}
          <Link to="/dang-ky" className="auth-link">
            Đăng ký
          </Link>
        </p>
      </div>
    </div>
  );
}
