import pandas as pd

from etl.core.autoclean import missing_fill_params, numeric_casts


def test_numeric_casts_infer_mixed_numeric_text_but_keep_identifiers():
    df = pd.DataFrame({
        "age": ["20", "40", "bad", "60", None],
        "phone": ["0123456789", "0987654321", None, "0112233445", "0998877665"],
        "account": ["1234567890123456", "2234567890123456", None, "3234567890123456", "4234567890123456"],
    })

    assert numeric_casts(df, {"age": "string", "phone": "string", "account": "string"}) == {"age": "int"}


def test_missing_fill_params_apply_type_policy_and_leave_sparse_columns():
    df = pd.DataFrame({
        "age": pd.Series([20, None, 40, 60], dtype="Int64"),
        "active": pd.Series([True, None, True, False], dtype="boolean"),
        "city": ["Hà Nội", None, "Đà Nẵng", "Hà Nội"],
        "mostly_missing": [None, None, "x", None],
    })

    fill_stat, fill = missing_fill_params(df, {
        "age": "int", "active": "bool", "city": "string", "mostly_missing": "string",
    })

    assert fill_stat == {"age": "median", "active": "mode"}
    assert fill == {"city": "Không xác định"}
