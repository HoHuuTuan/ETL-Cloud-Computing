import pandas as pd
import pytest

from etl.core import registry


def tf(name, **p):
    return registry.create("transformer", name, **p)


def test_cast_types(orders, ctx):
    out = tf("cast_types", columns={"amount": "float", "order_id": "int",
                                    "created_at": "date", "status": "str"}).transform(orders, ctx)
    assert out["amount"].dtype == "float64"
    assert str(out["order_id"].dtype) == "Int64"
    assert pd.api.types.is_datetime64_any_dtype(out["created_at"])
    assert pd.isna(out["amount"].iloc[3])
    assert not pd.api.types.is_numeric_dtype(orders["amount"])  # không sửa df gốc


def test_cast_errors_raise_vs_coerce(ctx):
    df = pd.DataFrame({"x": ["1", "abc"]})
    with pytest.raises(ValueError):
        tf("cast_types", columns={"x": "int"}).transform(df, ctx)
    out = tf("cast_types", columns={"x": "int"}, errors="coerce").transform(df, ctx)
    assert out["x"].isna().tolist() == [False, True]


def test_cast_bool_and_unknown_column(ctx):
    df = pd.DataFrame({"b": ["yes", "0", None]})
    out = tf("cast_types", columns={"b": "bool"}).transform(df, ctx)
    assert out["b"].tolist()[:2] == [True, False] and pd.isna(out["b"].iloc[2])
    with pytest.raises(KeyError):
        tf("cast_types", columns={"zzz": "int"}).transform(df, ctx)


def test_handle_nulls_fill_and_drop(ctx):
    df = pd.DataFrame({"a": [1.0, None, 3.0], "b": ["x", None, "z"]})
    out = tf("handle_nulls", fill_stat={"a": "mean"}, fill={"b": "?"}).transform(df, ctx)
    assert out["a"].tolist() == [1.0, 2.0, 3.0] and out["b"].tolist() == ["x", "?", "z"]
    out = tf("handle_nulls", drop_subset=["a"]).transform(df, ctx)
    assert len(out) == 2


def test_handle_nulls_invalid_stat():
    with pytest.raises(ValueError):
        tf("handle_nulls", fill_stat={"a": "banana"})


def test_drop_duplicates(orders, ctx):
    assert len(tf("drop_duplicates").transform(orders, ctx)) == 4
    assert len(tf("drop_duplicates", subset=["customer_id"]).transform(orders, ctx)) == 3


def test_rename_columns(orders, ctx):
    out = tf("rename_columns", mapping={"amount": "total"}).transform(orders, ctx)
    assert "total" in out and "amount" not in out
    with pytest.raises(KeyError):
        tf("rename_columns", mapping={"nope": "x"}).transform(orders, ctx)


def test_filter_rows(orders, ctx):
    out = tf("filter_rows", conditions=[{"column": "status", "op": "eq", "value": "paid"},
                                        {"column": "order_id", "op": "ge", "value": 2}]).transform(orders, ctx)
    assert out["order_id"].tolist() == [2, 2, 4]
    out = tf("filter_rows", conditions=[{"column": "amount", "op": "is_null"}]).transform(orders, ctx)
    assert out["order_id"].tolist() == [3]
    out = tf("filter_rows", conditions=[{"column": "status", "op": "in", "value": ["cancelled"]}]).transform(orders, ctx)
    assert len(out) == 1


def test_filter_invalid_op():
    with pytest.raises(ValueError):
        tf("filter_rows", conditions=[{"column": "a", "op": "__import__"}])


def test_join_dataframe(orders, customers, ctx):
    out = tf("join", right=customers, on="customer_id", how="left").transform(orders, ctx)
    assert out["name"].tolist() == ["An", "Binh", "Binh", "Chi", "An"]


def test_join_from_extractor_config(tmp_path, orders, customers, ctx):
    f = tmp_path / "c.csv"; customers.to_csv(f, index=False)
    j = tf("join", right={"type": "csv", "params": {"path": str(f)}}, on="customer_id", how="inner")
    assert len(j.transform(orders, ctx)) == 5


def test_join_requires_keys(customers):
    with pytest.raises(ValueError):
        tf("join", right=customers)


def test_aggregate(orders, ctx):
    df = orders.assign(amount=pd.to_numeric(orders["amount"]))
    out = tf("aggregate", group_by=["customer_id"],
             aggs={"total": ["amount", "sum"], "n": ["order_id", "count"]}).transform(df, ctx)
    got = out.set_index("customer_id")
    assert got.loc[10, "total"] == 150.5 and got.loc[11, "n"] == 2


def test_aggregate_invalid_func():
    with pytest.raises(ValueError):
        tf("aggregate", group_by=["a"], aggs={"x": ["b", "eval"]})
