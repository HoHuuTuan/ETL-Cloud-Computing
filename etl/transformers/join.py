import pandas as pd

from etl.core import registry
from etl.core.base import Transformer
from etl.core.registry import register


@register("join")
class Join(Transformer):
    """params:
      right : DataFrame, hoặc {type, params} của một extractor (nguồn bên phải)
      on | (left_on, right_on), how='left'|'inner'|'right'|'outer', suffixes=('', '_right')
    """

    def validate(self):
        self._require("right")
        if not (self.params.get("on") or (self.params.get("left_on") and self.params.get("right_on"))):
            raise ValueError("join cần 'on' hoặc cả 'left_on' và 'right_on'")
        right = self.params["right"]
        self._right_extractor = None
        if not isinstance(right, pd.DataFrame):
            self._right_extractor = registry.create("extractor", right["type"], **right.get("params", {}))

    def transform(self, df, ctx):
        right = (self.params["right"] if self._right_extractor is None
                 else self._right_extractor.extract(ctx))
        return df.merge(right, how=self.params.get("how", "left"),
                        on=self.params.get("on"),
                        left_on=self.params.get("left_on"), right_on=self.params.get("right_on"),
                        suffixes=tuple(self.params.get("suffixes", ("", "_right"))))
