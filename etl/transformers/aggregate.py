import pandas as pd

from etl.core.base import Transformer
from etl.core.registry import register

_FUNCS = {"sum", "mean", "min", "max", "count", "nunique", "first", "last", "median", "std"}


@register("aggregate")
class Aggregate(Transformer):
    """params: group_by=[cols], aggs={tên_cột_ra: [cột_nguồn, hàm]}  (hàm: sum mean min max count nunique first last median std)"""

    def validate(self):
        self._require("group_by", "aggs")
        for out, (_, fn) in self.params["aggs"].items():
            if fn not in _FUNCS:
                raise ValueError(f"Hàm aggregate không hợp lệ: {fn}")

    def transform(self, df, ctx):
        named = {out: pd.NamedAgg(column=col, aggfunc=fn)
                 for out, (col, fn) in self.params["aggs"].items()}
        return df.groupby(self.params["group_by"], as_index=False, dropna=False).agg(**named)
