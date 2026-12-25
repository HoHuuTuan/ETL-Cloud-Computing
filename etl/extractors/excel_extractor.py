import pandas as pd

from etl.core.base import Extractor
from etl.core.registry import register


@register("excel")
class ExcelExtractor(Extractor):


    def validate(self):
        self._require("path")

    def sheets(self) -> list[str]:
        with pd.ExcelFile(self.params["path"], engine="openpyxl") as book:
            return [str(s) for s in book.sheet_names]

    def extract(self, ctx):
        names = self.sheets()
        sheet = self.params.get("sheet") or names[0]
        if sheet not in names:
            raise ValueError(f"Không có trang tính {sheet!r}")
        df = pd.read_excel(self.params["path"], sheet_name=sheet, engine="openpyxl", dtype=object).infer_objects()
        # tiêu đề trống ("Unnamed: 3") -> "Cột 4"
        df.columns = [f"Cột {i + 1}" if str(c).startswith("Unnamed:") else str(c) for i, c in enumerate(df.columns)]
        for c in df.columns:
            if df[c].dtype == object:
                df[c] = df[c].map(lambda v: v if v is None or isinstance(v, str) or pd.isna(v) else str(v))
        return df
