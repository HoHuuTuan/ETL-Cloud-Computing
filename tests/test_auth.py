"""Đăng ký / đăng nhập / xem thông tin, dùng SQLite tạm (không cần server)."""
import pytest
from fastapi.testclient import TestClient

from etl.api import app
from etl.auth import security
from etl.auth.store import AuthStore, get_auth_store


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("AUTH_JWT_SECRET", "test-secret-" + "x" * 32)
    monkeypatch.setattr(security, "_ITERATIONS", 1_000)  # băm nhanh cho test
    store = AuthStore(f"sqlite:///{tmp_path / 'auth.db'}")
    store.init_db()
    app.dependency_overrides[get_auth_store] = lambda: store
    yield TestClient(app)
    app.dependency_overrides.clear()


def register(client, email="an@example.com", password="matkhau123", name="An", **extra):
    body = {"full_name": name, "email": email, "password": password, "confirm_password": password,
            "accept_terms": True, **extra}
    return client.post("/api/auth/register", json=body)


def test_register_returns_token_and_new_tenant(client):
    r = register(client)
    assert r.status_code == 201
    body = r.json()
    assert body["access_token"] and body["token_type"] == "bearer"
    assert body["user"]["email"] == "an@example.com"
    assert body["user"]["tenant_id"].startswith("t_")
    assert body["user"]["role"] == "owner" and body["user"]["plan"] == "free"
    assert "password" not in str(body)


def test_two_users_get_different_tenants(client):
    a = register(client, "a@example.com").json()["user"]["tenant_id"]
    b = register(client, "b@example.com").json()["user"]["tenant_id"]
    assert a != b


def test_register_duplicate_email_case_insensitive(client):
    register(client, "An@Example.com")
    r = register(client, "an@example.com ")
    assert r.status_code == 409


@pytest.mark.parametrize("override,message", [
    ({"email": ""}, "Vui lòng nhập email và mật khẩu."),
    ({"email": "khong-phai-email"}, "Email không hợp lệ."),
    ({"password": "ngan", "confirm_password": "ngan"}, "Mật khẩu phải có ít nhất 8 ký tự."),
    ({"confirm_password": "khac-hoan-toan"}, "Mật khẩu nhập lại không khớp."),
    ({"accept_terms": False}, "Bạn cần đồng ý với điều khoản sử dụng."),
    ({"accept_terms": None}, "Bạn cần đồng ý với điều khoản sử dụng."),
])
def test_register_validation_messages(client, override, message):
    body = {"full_name": "An", "email": "x@example.com", "password": "matkhau123",
            "confirm_password": "matkhau123", "accept_terms": True, **override}
    r = client.post("/api/auth/register", json=body)
    assert r.status_code == 422 and r.json()["detail"] == message


def test_malformed_body_gets_vietnamese_message(client):
    r = client.post("/api/auth/login", content="khong phai json", headers={"Content-Type": "application/json"})
    assert r.status_code == 422 and r.json()["detail"] == "Dữ liệu gửi lên không hợp lệ."


def test_login_requires_fields(client):
    r = client.post("/api/auth/login", json={"email": "  ", "password": ""})
    assert r.status_code == 422 and r.json()["detail"] == "Vui lòng nhập email và mật khẩu."


def test_remember_gives_longer_session(client):
    register(client)
    short = client.post("/api/auth/login", json={"email": "an@example.com", "password": "matkhau123"}).json()
    long = client.post("/api/auth/login", json={"email": "an@example.com", "password": "matkhau123",
                                                 "remember": True}).json()
    assert long["expires_in"] > short["expires_in"]


def test_login_ok_and_me(client):
    register(client)
    r = client.post("/api/auth/login", json={"email": "AN@example.com", "password": "matkhau123"})
    assert r.status_code == 200
    token = r.json()["access_token"]
    claims = security.decode_token(token)
    assert claims["tenant_id"] == r.json()["user"]["tenant_id"]

    me = client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert me.status_code == 200 and me.json()["email"] == "an@example.com"


@pytest.mark.parametrize("email,password", [("an@example.com", "saimatkhau"), ("khongco@example.com", "matkhau123")])
def test_login_wrong_credentials_same_message(client, email, password):
    register(client)
    r = client.post("/api/auth/login", json={"email": email, "password": password})
    assert r.status_code == 401
    assert r.json()["detail"] == "Email hoặc mật khẩu không đúng."


@pytest.mark.parametrize("headers", [{}, {"Authorization": "Bearer abc.def.ghi"}])
def test_me_requires_valid_token(client, headers):
    assert client.get("/api/auth/me", headers=headers).status_code == 401


def test_password_hash_roundtrip():
    h = security.hash_password("bi-mat", iterations=1_000)
    assert h.startswith("pbkdf2_sha256$") and "bi-mat" not in h
    assert security.verify_password("bi-mat", h)
    assert not security.verify_password("sai", h)
    assert not security.verify_password("bi-mat", "rac")
