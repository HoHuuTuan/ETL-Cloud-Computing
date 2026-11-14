from io import BytesIO
import json

import pandas as pd

from etl.core.base import Extractor
from etl.core.registry import register
from etl.core.storage import resolve_client
from etl.extractors.json_extractor import parse_json


@register("minio")
class MinioExtractor(Extractor):
    """params: bucket, object_name, format = csv|json|jsonl|parquet (mặc định đoán theo đuôi file),
    client (tuỳ chọn) hoặc endpoint/access_key/secret_key/secure (hoặc biến môi trường MINIO_*)."""

    def validate(self):
        self._require("bucket", "object_name")
        self.fmt = (self.params.get("format")
                    or self.params["object_name"].rsplit(".", 1)[-1]).lower()
        if self.fmt not in {"csv", "json", "jsonl", "parquet"}:
            raise ValueError(f"Định dạng không hỗ trợ: {self.fmt}")

    def extract(self, ctx):
        client = resolve_client(self.params)
        resp = client.get_object(self.params["bucket"], self.params["object_name"])
        try:
            raw = resp.read()
        finally:
            resp.close()
            resp.release_conn()
        buf = BytesIO(raw)
        if self.fmt == "csv":
            return pd.read_csv(buf)
        if self.fmt == "parquet":
            return pd.read_parquet(buf)
        if self.fmt == "jsonl":
            return pd.read_json(buf, lines=True)
        return parse_json(json.loads(raw), self.params.get("record_path"))
