from etl.core.base import Transformer
from etl.core.registry import register

_STATS = {"mean", "median", "mode", "min", "max"}


@register("handle_nulls")
class HandleNulls(Transformer):
    """Thứ tự: fill_stat -> fill -> drop.
    params: fill={col: giá_trị}, fill_stat={col: mean|median|mode|min|max},
            drop_subset=[cols] (None = không xoá), drop_how='any'|'all'"""

    def validate(self):
        for stat in self.params.get("fill_stat", {}).values():
            if stat not in _STATS:
                raise ValueError(f"fill_stat không hợp lệ: {stat}")

    def transform(self, df, ctx):
        out = df.copy()
        for col, stat in self.params.get("fill_stat", {}).items():
            s = out[col]
            val = s.mode().iloc[0] if stat == "mode" else getattr(s, stat)()
            out[col] = s.fillna(val)
        for col, val in self.params.get("fill", {}).items():
            out[col] = out[col].fillna(val)
        subset = self.params.get("drop_subset")
        if subset:
            out = out.dropna(subset=subset, how=self.params.get("drop_how", "any"))
        return out.reset_index(drop=True)
