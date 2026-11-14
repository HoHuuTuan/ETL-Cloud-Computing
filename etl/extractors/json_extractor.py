import json

import pandas as pd

from etl.core.base import Extractor
from etl.core.registry import register


@register("json")
class JsonExtractor(Extractor):
    """params: path (bắt buộc), lines=False (JSON Lines), record_path=None (list key lồng nhau)"""

    def validate(self):
        self._require("path")

    def extract(self, ctx):
        p = self.params
        if p.get("lines"):
            return pd.read_json(p["path"], lines=True)
        with open(p["path"], encoding=p.get("encoding", "utf-8")) as f:
            data = json.load(f)
        return parse_json(data, p.get("record_path"))


def parse_json(data, record_path=None) -> pd.DataFrame:
    if record_path:
        return pd.json_normalize(data, record_path=record_path)
    if isinstance(data, dict):
        data = [data]
    return pd.json_normalize(data)
