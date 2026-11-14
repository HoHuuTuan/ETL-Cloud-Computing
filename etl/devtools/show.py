import sys
from io import BytesIO
import pandas as pd
from etl.core.storage import get_minio_client


def main(uri: str) -> None:
    if not uri.startswith("s3://"):
        raise SystemExit("Dùng dạng s3://bucket/duong/dan/file.parquet")
    bucket, _, key = uri[5:].partition("/")
    resp = get_minio_client().get_object(bucket,key)
    try:
        data = resp.read()
    finally:
        resp.close(); resp.release_conn()
    pd.set_option("display.width",200)
    print(pd.read_parquet(BytesIO(data)).to_string(index=False))


if  __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "")