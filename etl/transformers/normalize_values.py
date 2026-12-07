from etl.core.base import Transformer
from etl.core.registry import register
from etl.core.textclean import clean_text


@register("normalize_values")
class NormalizeValues(Transformer):
    """Chuẩn hoá giá trị văn bản: bỏ khoảng trắng thừa, ký hiệu thiếu thành ô trống, bỏ cột rỗng.

    params: strip_whitespace=True, na_values=[...], drop_empty_columns=[cột...]
    Cột trong drop_empty_columns chỉ bị bỏ nếu thật sự không còn giá trị nào sau khi làm sạch.
    """

    def transform(self, df, ctx):
        strip = self.params.get("strip_whitespace", True)
        na = self.params.get("na_values", [])
        out = df.copy()
        for col in out.columns:
            out[col] = clean_text(out[col], na, strip)
        drop = [c for c in self.params.get("drop_empty_columns", []) if c in out.columns and out[c].isna().all()]
        return out.drop(columns=drop)
