from io import BytesIO

from etl.core.base import Loader
from etl.core.registry import register
from etl.loaders.parquet_minio import build_key


@register("parquet_s3")
class ParquetS3Loader(Loader):
    """Write a Parquet file to Amazon S3."""

    def validate(self):
        self._require("bucket")

    def load(self, df, ctx):
        import boto3

        p = self.params

        client = boto3.client(
            "s3",
            region_name=p.get("region", "us-east-1"),
        )

        bucket = p["bucket"]

        key = build_key(
            ctx,
            p.get("dataset", "data"),
            p.get("prefix", "curated"),
        )

        buffer = BytesIO()

        df.to_parquet(
            buffer,
            engine="pyarrow",
            index=False,
            compression=p.get("compression", "snappy"),
        )

        size = buffer.tell()
        buffer.seek(0)

        client.put_object(
            Bucket=bucket,
            Key=key,
            Body=buffer,
            ContentType="application/octet-stream",
        )

        self.last_write_stats = {
            "bytes": size,
            "objects": 1,
        }

        return f"s3://{bucket}/{key}"
