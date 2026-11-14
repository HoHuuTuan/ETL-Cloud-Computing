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
            engine = create_engine(self.params["url"])
        try:
            bind = {"tenant_id": ctx.tenant_id, **self.params.get("params", {})}
            with engine.connect() as conn:
                return pd.read_sql_query(text(self.params["query"]), conn, params=bind)
        finally:
            if own:
                engine.dispose()
