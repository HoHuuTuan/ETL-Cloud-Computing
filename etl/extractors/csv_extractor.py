import pandas as pd

from etl.core.base import Extractor
from etl.core.registry import register


@register("csv")
class CsvExtractor(Extractor):
    """params: path (bắt buộc), sep=",", encoding="utf-8", dtype=None, usecols=None"""

    def validate(self):
        self._require("path")

    def extract(self, ctx):
        p = self.params
        return pd.read_csv(p["path"], sep=p.get("sep", ","), encoding=p.get("encoding", "utf-8"),
                           dtype=p.get("dtype"), usecols=p.get("usecols"))
