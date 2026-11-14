from etl.core.base import Transformer
from etl.core.registry import register


@register("rename_columns")
class RenameColumns(Transformer):
    """params: mapping={cột_cũ: cột_mới}"""

    def validate(self):
        self._require("mapping")

    def transform(self, df, ctx):
        missing = [c for c in self.params["mapping"] if c not in df.columns]
        if missing:
            raise KeyError(f"Không có cột: {missing}")
        return df.rename(columns=self.params["mapping"])
