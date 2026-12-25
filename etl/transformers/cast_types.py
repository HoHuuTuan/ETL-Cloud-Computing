import pandas as pd

from etl.core.base import Transformer
from etl.core.registry import register
from etl.core.textclean import clean_text, from_day_first, from_decimal_comma

_TRUE = {"true", "1", "yes", "y", "t"}
_FALSE = {"false", "0", "no", "n", "f"}


def _to_bool(s: pd.Series, errors: str) -> pd.Series:
    low = s.astype("string").str.strip().str.lower()
    out = pd.Series(pd.NA, index=s.index, dtype="boolean")
    out[low.isin(_TRUE)] = True
    out[low.isin(_FALSE)] = False
    bad = low.notna() & out.isna()
    if bad.any() and errors == "raise":
        raise ValueError(f"Không ép được sang bool: {low[bad].unique().tolist()}")
    return out


@register("cast_types")
class CastTypes(Transformer):
    """params: columns={col: int|float|str|bool|datetime|date}, errors='raise'|'coerce'
    Tuỳ chọn cho dữ liệu thô (chạy TRƯỚC khi ép kiểu, chỉ trên các cột được ép):
      na_values=[...]            ký hiệu thiếu ('N/A', 'null'...) -> ô trống; kèm bỏ khoảng trắng thừa
      decimal_comma_columns=[..] cột số kiểu 1.234,5
      day_first_columns=[..]     cột ngày kiểu 29/11/2026 (ngày trước, tháng sau)"""

    def validate(self):
        self._require("columns")

    def transform(self, df, ctx):
        errors = self.params.get("errors", "raise")
        na_values = self.params.get("na_values")
        dec_cols = set(self.params.get("decimal_comma_columns", []))
        day_cols = set(self.params.get("day_first_columns", []))
        out = df.copy()
        for col, typ in self.params["columns"].items():
            if col not in out.columns:
                raise KeyError(f"Không có cột '{col}'")
            t = typ.lower()
            s = out[col]
            if na_values is not None:
                s = clean_text(s, na_values)
            if col in dec_cols:
                s = from_decimal_comma(s)
            if col in day_cols:
                s = from_day_first(s)
            if t in ("int", "integer"):
                out[col] = pd.to_numeric(s, errors=errors).astype("Int64")
            elif t in ("float", "double"):
                out[col] = pd.to_numeric(s, errors=errors).astype("float64")
            elif t in ("str", "string"):
                out[col] = s.astype("string")
            elif t in ("bool", "boolean"):
                out[col] = _to_bool(s, errors)
            elif t in ("datetime", "timestamp"):
                out[col] = pd.to_datetime(s, errors=errors, format="mixed")
            elif t == "date":
                out[col] = pd.to_datetime(s, errors=errors, format="mixed").dt.normalize()
            else:
                raise ValueError(f"Kiểu không hỗ trợ: {typ}")
        return out
