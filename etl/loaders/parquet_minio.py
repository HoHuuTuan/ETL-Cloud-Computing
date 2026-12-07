import re
import pandas as pd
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
        if not re.fullmatch(r"[A-Za-z0-9_/-]*", prefix) or ".." in prefix.split("/"):
            raise ValueError(f"prefix không hợp lệ: {prefix!r}")
        partitions = self.params.get("partition_by", [])
        if isinstance(partitions, str):
            partitions = [partitions]
        if not isinstance(partitions, list) or any(
            not isinstance(c, str) or not re.fullmatch(r"[A-Za-z0-9_]+", c) for c in partitions
        ):
            raise ValueError("partition_by phải là tên cột hợp lệ hoặc danh sách tên cột")
        max_rows = self.params.get("max_rows_per_file")
        if max_rows is not None and (not isinstance(max_rows, int) or isinstance(max_rows, bool) or max_rows <= 0):
            raise ValueError("max_rows_per_file phải là số nguyên dương")

    def load(self, df, ctx):
        p = self.params
        self.last_write_stats = {"bytes": 0, "objects": 0}
        client = resolve_client(p)
        bucket = p["bucket"]
        if not client.bucket_exists(bucket):
            client.make_bucket(bucket)
        base_key = build_key(ctx, p.get("dataset", "data"), p.get("prefix", ""))
        partitions = p.get("partition_by", [])
        if isinstance(partitions, str):
            partitions = [partitions]
        missing = [c for c in partitions if c not in df.columns]
        if missing:
            raise ValueError(f"Không tìm thấy cột partition: {missing}")
        compression = p.get("compression", "snappy")
        max_rows = p.get("max_rows_per_file")
        if not partitions and not max_rows:
            buf = BytesIO()
            df.to_parquet(buf, engine="pyarrow", index=False, compression=compression)
            size = buf.tell()
            buf.seek(0)
            client.put_object(bucket, base_key, buf, length=size, content_type="application/octet-stream")
            self.last_write_stats = {"bytes": size, "objects": 1}
            return f"s3://{bucket}/{base_key}"

        # Dataset dạng Hive: column=value/column=value/part-xxxxx.parquet.
        # Chunk theo max_rows_per_file để tránh tạo một file cực lớn.
        root = base_key[:-8] if base_key.endswith(".parquet") else base_key
        groups = [((), df)]
        if partitions:
            groups = list(df.groupby(partitions, dropna=False, sort=False))
        written = []
        for group_index, (values, part_df) in enumerate(groups):
            if not isinstance(values, tuple):
                values = (values,)
            folder = root
            for col, value in zip(partitions, values):
                safe_value = "null" if pd.isna(value) else str(value)
                safe_value = re.sub(r"[^A-Za-z0-9_.=-]", "_", safe_value)
                folder += f"/{col}={safe_value}"
            chunks = ([part_df.iloc[i:i + max_rows] for i in range(0, len(part_df), max_rows)]
                      if max_rows and len(part_df) else [part_df])
            for chunk_index, chunk in enumerate(chunks):
                key = f"{folder}/part-{group_index:05d}-{chunk_index:05d}.parquet"
                buf = BytesIO()
                chunk.to_parquet(buf, engine="pyarrow", index=False, compression=compression)
                size = buf.tell(); buf.seek(0)
                client.put_object(bucket, key, buf, length=size, content_type="application/octet-stream")
                written.append(key)
                self.last_write_stats["bytes"] += size
                self.last_write_stats["objects"] += 1
        return f"s3://{bucket}/{root}/"
