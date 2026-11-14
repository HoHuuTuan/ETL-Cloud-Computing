from datetime import date

import pytest

from etl import cli
from etl.core.config import expand_env, render, load_pipeline_config


def test_expand_env_and_default(monkeypatch):
    monkeypatch.setenv("DB", "sqlite://")
    assert expand_env({"u": "${DB}", "x": ["${NOPE:-fallback}"]}) == {"u": "sqlite://", "x": ["fallback"]}


def test_expand_env_missing_raises(monkeypatch):
    monkeypatch.delenv("NOPE", raising=False)
    with pytest.raises(ValueError):
        expand_env("${NOPE}")


def test_render_tenant_and_date():
    out = render({"o": "c/{{tenant_id}}/{{run_date}}.csv"}, "acme", date(2026, 11, 7))
    assert out == {"o": "c/acme/2026-11-07.csv"}


def test_load_pipeline_config(tmp_path, monkeypatch):
    monkeypatch.setenv("B", "curated")
    f = tmp_path / "p.yaml"
    f.write_text("load: {type: parquet_minio, params: {bucket: '${B}', dataset: '{{tenant_id}}'}}")
    cfg = load_pipeline_config(str(f), "acme", date(2026, 11, 7))
    assert cfg["load"]["params"] == {"bucket": "curated", "dataset": "acme"}


def test_shipped_pipelines_are_valid(monkeypatch):
    """Mọi file trong pipelines/ phải dựng được (đúng tên module + tham số)."""
    import glob
    from etl.core.pipeline import Pipeline
    monkeypatch.setenv("SOURCE_DB_URL", "sqlite://")
    monkeypatch.setenv("MINIO_ENDPOINT", "x"); monkeypatch.setenv("MINIO_ACCESS_KEY", "x")
    monkeypatch.setenv("MINIO_SECRET_KEY", "x")
    files = glob.glob("pipelines/*.yaml")
    assert files
    for f in files:
        cfg = load_pipeline_config(f, "acme", date(2026, 11, 7))
        # dựng thật (không chạy): loader/minio extractor chỉ tạo client khi chạy
        Pipeline.from_config(cfg)


def test_run_all_isolates_failures(tmp_path, monkeypatch):
    t = tmp_path / "t.yaml"
    t.write_text("tenants:\n  a: {pipelines: [p1]}\n  b: {pipelines: [p2]}\n")

    def fake_run_one(p, tenant, d, run_id=""):
        if tenant == "a":
            raise RuntimeError("boom")
        return "s3://ok"
    monkeypatch.setattr(cli, "run_one", fake_run_one)
    res = cli.run_all(str(t), date(2026, 11, 7))
    assert [r["status"] for r in res] == ["failed", "ok"]
    assert "boom" in res[0]["error"]


def test_cli_list(capsys):
    assert cli.main(["list"]) == 0
    assert "parquet_minio" in capsys.readouterr().out


def test_yaml_on_key_is_not_boolean(tmp_path):
    f = tmp_path / "p.yaml"
    f.write_text("transform:\n  - type: join\n    params: {on: customer_id}\n")
    cfg = load_pipeline_config(str(f), "acme", date(2026, 11, 7))
    assert cfg["transform"][0]["params"] == {"on": "customer_id"}
