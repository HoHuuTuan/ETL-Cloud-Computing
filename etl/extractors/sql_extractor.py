import pandas as pd
from sqlalchemy import create_engine, text

from etl.core.base import Extractor
from etl.core.registry import register


@register("sql")
class SqlExtractor(Extractor):
    """Đọc PostgreSQL / MySQL (và mọi DB SQLAlchemy hỗ trợ).

    params:
      url    : 'postgresql+psycopg2://u:p@host/db' | 'mysql+pymysql://u:p@host/db'
      query  : câu SELECT, dùng bind param (:ten). Luôn có sẵn :tenant_id.
      params : dict bind bổ sung
      connect_timeout : giây chờ kết nối (mặc định 10) – tránh treo worker khi DB từ xa không phản hồi
      engine : (tuỳ chọn) engine dựng sẵn
    """

    def validate(self):
        self._require("query")
        if not (self.params.get("url") or self.params.get("engine")):
            raise ValueError("sql extractor cần 'url' hoặc 'engine'")
        head = self.params["query"].lstrip().lower()
        if not head.startswith(("select", "with")):
            raise ValueError("Chỉ cho phép câu lệnh SELECT/WITH")

    def extract(self, ctx):
        engine = self.params.get("engine")
        own = engine is None
        if own:
            url = self.params["url"]
            # sqlite (dùng khi test) không có connect_timeout; PostgreSQL/MySQL đều nhận tham số này
            args = {} if url.startswith("sqlite") else {"connect_timeout": int(self.params.get("connect_timeout", 10))}
            engine = create_engine(url, pool_pre_ping=True, connect_args=args)
        try:
            bind = {"tenant_id": ctx.tenant_id, **self.params.get("params", {})}
            with engine.connect() as conn:
                return pd.read_sql_query(text(self.params["query"]), conn, params=bind)
        finally:
            if own:
                engine.dispose()
