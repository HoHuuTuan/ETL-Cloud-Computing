import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Field } from "../components/inputs";
import { Notice } from "../components/ui";
import { login } from "../lib/auth";

export default function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function onSubmit(e) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setError("");
    setLoading(true);
    try {
      // gửi nguyên dữ liệu form, backend tự kiểm tra và trả thông báo lỗi
      await login({
        email: form.get("email"),
        password: form.get("password"),
        remember: form.get("remember") === "on",
      });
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
        <h1 className="auth-title">Đăng nhập</h1>

        {error && <Notice tone="error" title={error} />}

        <form className="auth-form" onSubmit={onSubmit} noValidate>
          <Field label="Email">
            <input
              className="input"
              type="email"
              name="email"
              placeholder="ban@congty.com"
              autoComplete="email"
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

          <div className="auth-row">
            <label className="check auth-check">
              <input type="checkbox" name="remember" />
              <span>Ghi nhớ đăng nhập</span>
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
