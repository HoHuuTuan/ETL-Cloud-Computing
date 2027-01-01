from io import BytesIO

import pandas as pd

from etl.core.base import Extractor
from etl.core.registry import register


@register("s3_csv")
class S3CSVExtractor(Extractor):
    """Read CSV directly from Amazon S3."""

    def validate(self):
        self._require("bucket", "key")

    def extract(self, ctx):
        import boto3

        p = self.params

        client = boto3.client(
            "s3",
            region_name=p.get("region", "us-east-1"),
        )

        response = client.get_object(
            Bucket=p["bucket"],
            Key=p["key"],
        )

        body = response["Body"]

        try:
            data = body.read()
        finally:
            body.close()

        return pd.read_csv(
            BytesIO(data),
            sep=p.get("sep", ","),
            encoding=p.get("encoding", "utf-8"),
        )
