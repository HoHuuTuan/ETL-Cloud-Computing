import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Field } from "../components/inputs";
import { Notice } from "../components/ui";
import { register } from "../lib/auth";
import Icon from "../components/Icon";

export default function RegisterPage() {
  const navigate = useNavigate();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function onSubmit(e) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setError("");
    setLoading(true);
    try {
      // gửi nguyên dữ liệu form, backend tự kiểm tra (độ dài, khớp mật khẩu, điều khoản...) và trả thông báo lỗi
      await register({
        full_name: form.get("fullName"),
        email: form.get("email"),
        password: form.get("password"),
        confirm_password: form.get("confirmPassword"),
        accept_terms: form.get("terms") === "on",
      }); // đăng ký xong backend trả token -> đăng nhập luôn
      navigate("/nguon", { replace: true });
    } catch (err) {
      setError(err.message);
      setLoading(false);
    }
  }

  return (
    <div className="auth-page">
      <div className="auth-card">
        <div className="auth-brand"><span className="auth-logo"><Icon name="layers" size={19} strokeWidth={2} /></span><span>ETL Studio</span></div>
        <h1 className="auth-title">Tạo không gian làm việc</h1>
        <p className="auth-subtitle">Bắt đầu biến dữ liệu thô thành dữ liệu sẵn sàng sử dụng.</p>

        {error && <Notice tone="error" title={error} />}

        <form className="auth-form" onSubmit={onSubmit} noValidate>
          <Field label="Họ và tên">
            <input
              className="input"
              type="text"
              name="fullName"
              placeholder="Nguyễn Văn A"
              autoComplete="name"
            />
          </Field>

          <Field label="Email">
            <input
              className="input"
              type="email"
              name="email"
              placeholder="ban@congty.com"
              autoComplete="email"
            />
          </Field>

          <Field label="Mật khẩu" hint="Tối thiểu 8 ký tự.">
            <input
              className="input"
              type="password"
              name="password"
              placeholder="••••••••"
              autoComplete="new-password"
            />
          </Field>

          <Field label="Nhập lại mật khẩu">
            <input
              className="input"
              type="password"
              name="confirmPassword"
              placeholder="••••••••"
              autoComplete="new-password"
            />
          </Field>

          <label className="check auth-check">
            <input type="checkbox" name="terms" />
            <span>
              Tôi đồng ý với{" "}
              <a href="#" className="auth-link">
                điều khoản sử dụng
              </a>
            </span>
          </label>

          <button type="submit" className="btn btn-primary auth-submit" disabled={loading}>
            {loading ? "Đang tạo tài khoản…" : "Đăng ký"}
          </button>
        </form>

        <p className="auth-foot">
          Đã có tài khoản?{" "}
          <Link to="/dang-nhap" className="auth-link">
            Đăng nhập
          </Link>
        </p>
      </div>
    </div>
  );
}
