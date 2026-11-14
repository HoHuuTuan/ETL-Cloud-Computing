import pandas as pd

from etl.core.base import Transformer
from etl.core.registry import register

_OPS = {
    "eq": lambda s, v: s == v,
    "ne": lambda s, v: s != v,
    "gt": lambda s, v: s > v,
    "ge": lambda s, v: s >= v,
    "lt": lambda s, v: s < v,
    "le": lambda s, v: s <= v,
    "in": lambda s, v: s.isin(v),
    "not_in": lambda s, v: ~s.isin(v),
    "is_null": lambda s, v: s.isna(),
    "not_null": lambda s, v: s.notna(),
    "contains": lambda s, v: s.astype("string").str.contains(v, na=False, regex=False),
}


@register("filter_rows")
class FilterRows(Transformer):
    """Điều kiện có cấu trúc (không eval chuỗi -> an toàn cho SaaS), kết hợp bằng AND.
    params: conditions=[{column, op, value}]  với op thuộc: eq ne gt ge lt le in not_in is_null not_null contains"""

    def validate(self):
        self._require("conditions")
        for c in self.params["conditions"]:
            if c.get("op") not in _OPS:
                raise ValueError(f"op không hợp lệ: {c.get('op')}")

    def transform(self, df, ctx):
        mask = pd.Series(True, index=df.index)
        for c in self.params["conditions"]:
            mask &= _OPS[c["op"]](df[c["column"]], c.get("value")).fillna(False)
        return df[mask].reset_index(drop=True)
