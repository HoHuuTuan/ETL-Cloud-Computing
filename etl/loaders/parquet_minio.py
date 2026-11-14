import re
from io import BytesIO

from etl.core.base import Loader
from etl.core.registry import register
from etl.core.storage import resolve_client


def build_key(ctx, dataset: str, prefix: str = "") -> str:
    """tenant_id/YYYY/MM/DD/<dataset>.parquet"""
    d = ctx.run_date
    name = f"{dataset}-{ctx.run_id}" if ctx.run_id else dataset
    parts = [prefix.strip("/")] if prefix else []
    parts += [ctx.tenant_id, f"{d.year:04d}", f"{d.month:02d}", f"{d.day:02d}", f"{name}.parquet"]
    return "/".join(parts)


@register("parquet_minio")
class ParquetMinioLoader(Loader):
    """params: bucket, dataset='data', prefix='', compression='snappy',
    client | endpoint/access_key/secret_key/secure (hoặc env MINIO_*)"""

    def validate(self):
        self._require("bucket")
        ds, prefix = self.params.get("dataset", "data"), self.params.get("prefix", "")
        if not re.fullmatch(r"[A-Za-z0-9_][A-Za-z0-9_.-]*", ds) or ".." in ds:
            raise ValueError(f"dataset không hợp lệ: {ds!r}")
        if not re.fullmatch(r"[A-Za-z0-9_/-]*", prefix):
            raise ValueError(f"prefix không hợp lệ: {prefix!r}")

    def load(self, df, ctx):
        p = self.params
        client = resolve_client(p)
        bucket = p["bucket"]
        if not client.bucket_exists(bucket):
            client.make_bucket(bucket)
        key = build_key(ctx, p.get("dataset", "data"), p.get("prefix", ""))
        buf = BytesIO()
        df.to_parquet(buf, engine="pyarrow", index=False, compression=p.get("compression", "snappy"))
        size = buf.tell()
        buf.seek(0)
        client.put_object(bucket, key, buf, length=size, content_type="application/octet-stream")
        return f"s3://{bucket}/{key}"
