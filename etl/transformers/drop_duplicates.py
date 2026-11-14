from etl.core.base import Transformer
from etl.core.registry import register


@register("drop_duplicates")
class DropDuplicates(Transformer):
    """params: subset=None (mọi cột), keep='first'|'last'|False"""

    def transform(self, df, ctx):
        return df.drop_duplicates(subset=self.params.get("subset"),
                                  keep=self.params.get("keep", "first")).reset_index(drop=True)
