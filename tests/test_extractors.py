import json
from io import BytesIO

import pandas as pd
import pytest
from sqlalchemy import create_engine

from etl.core import registry


def mk(name, **p):
    return registry.create("extractor", name, **p)


def test_csv(tmp_path, orders, ctx):
    f = tmp_path / "o.csv"; orders.to_csv(f, index=False)
    df = mk("csv", path=str(f)).extract(ctx)
    assert len(df) == 5 and list(df.columns) == list(orders.columns)


def test_csv_custom_sep_and_usecols(tmp_path, ctx):
    f = tmp_path / "o.csv"; f.write_text("a;b\n1;2\n3;4\n")
    df = mk("csv", path=str(f), sep=";", usecols=["b"]).extract(ctx)
    assert df["b"].tolist() == [2, 4] and "a" not in df


def test_csv_requires_path():
    with pytest.raises(ValueError):
        mk("csv")


def test_json_array_and_nested(tmp_path, ctx):
    f = tmp_path / "d.json"
    f.write_text(json.dumps([{"id": 1, "user": {"name": "An"}}, {"id": 2, "user": {"name": "Binh"}}]))
    df = mk("json", path=str(f)).extract(ctx)
    assert df["user.name"].tolist() == ["An", "Binh"]


def test_json_record_path_and_lines(tmp_path, ctx):
    f = tmp_path / "d.json"; f.write_text(json.dumps({"data": {"items": [{"x": 1}, {"x": 2}]}}))
    assert mk("json", path=str(f), record_path=["data", "items"]).extract(ctx)["x"].tolist() == [1, 2]
    g = tmp_path / "d.jsonl"; g.write_text('{"x": 1}\n{"x": 2}\n')
    assert len(mk("json", path=str(g), lines=True).extract(ctx)) == 2


def test_sql_with_bind_and_tenant(tmp_path, ctx):
    # SQLAlchemy URL giống hệt PostgreSQL/MySQL, chỉ khác driver -> test bằng SQLite
    url = f"sqlite:///{tmp_path}/t.db"
    eng = create_engine(url)
    pd.DataFrame({"id": [1, 2, 3], "tenant_id": ["acme", "acme", "other"],
                  "v": [10, 20, 30]}).to_sql("t", eng, index=False)
    df = mk("sql", url=url, query="SELECT * FROM t WHERE tenant_id = :tenant_id AND v >= :min_v",
            params={"min_v": 20}).extract(ctx)
    assert df["id"].tolist() == [2]


def test_sql_rejects_non_select():
    with pytest.raises(ValueError):
        mk("sql", url="sqlite://", query="DROP TABLE t")


def test_sql_requires_url_or_engine():
    with pytest.raises(ValueError):
        mk("sql", query="SELECT 1")


@pytest.mark.parametrize("fmt", ["csv", "json", "parquet"])
def test_minio_formats(minio, orders, ctx, fmt):
    buf = BytesIO()
    if fmt == "csv": orders.to_csv(buf, index=False)
    elif fmt == "json": buf.write(orders.to_json(orient="records").encode())
    else: orders.to_parquet(buf, index=False)
    minio.objects[("raw", f"in/orders.{fmt}")] = buf.getvalue()
    df = mk("minio", bucket="raw", object_name=f"in/orders.{fmt}", client=minio).extract(ctx)
    assert len(df) == 5 and "order_id" in df.columns


def test_minio_missing_object(minio, ctx):
    with pytest.raises(KeyError):
        mk("minio", bucket="raw", object_name="nope.csv", client=minio).extract(ctx)


def test_minio_bad_format():
    with pytest.raises(ValueError):
        mk("minio", bucket="b", object_name="x.xml", client=object())
