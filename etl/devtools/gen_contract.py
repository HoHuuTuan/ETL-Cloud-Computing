"""python -m etl.devtools.gen_contract  -> sinh schema/pipeline.schema.json, docs/PIPELINE_CONTRACT.md, docs/example_pipeline.json"""
import json
from pathlib import Path

from etl.core.config import load_raw
from etl.core.contract import build_schema, render_markdown, validate_config

ROOT = Path(__file__).resolve().parents[2]


def main():
    (ROOT / "schema").mkdir(exist_ok=True); (ROOT / "docs").mkdir(exist_ok=True)
    (ROOT / "schema/pipeline.schema.json").write_text(
        json.dumps(build_schema(), indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    (ROOT / "docs/PIPELINE_CONTRACT.md").write_text(render_markdown(), encoding="utf-8")
    example = load_raw(str(ROOT / "pipelines/orders_revenue.yaml"))
    validate_config(example)
    (ROOT / "docs/example_pipeline.json").write_text(
        json.dumps(example, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print("Đã sinh: schema/pipeline.schema.json, docs/PIPELINE_CONTRACT.md, docs/example_pipeline.json")


if __name__ == "__main__":
    main()
