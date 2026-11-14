import copy
import glob
import json
from datetime import date
from pathlib import Path

import pytest
from jsonschema import Draft202012Validator

from etl import cli
from etl.core import registry
from etl.core.base import RunContext
from etl.core.config import load_raw
from etl.core.contract import SPECS, ConfigError, build_schema, render_markdown, validate_config

ROOT = Path(__file__).resolve().parent.parent

GOOD = {
    "version": 1, "name": "demo",
    "extract": {"type": "csv", "params": {"path": "a.csv"}},
    "transform": [
        {"type": "drop_duplicates"},
        {"type": "cast_types", "params": {"columns": {"amount": "float"}, "errors": "coerce"}},
        {"type": "filter_rows", "params": {"conditions": [{"column": "s", "op": "eq", "value": "paid"},
                                                           {"column": "a", "op": "is_null"},
                                                           {"column": "k", "op": "in", "value": [1, 2]}]}},
        {"type": "join", "params": {"right": {"type": "csv", "params": {"path": "b.csv"}},
                                     "left_on": "x", "right_on": "y", "how": "inner"}},
        {"type": "aggregate", "params": {"group_by": ["k"], "aggs": {"t": ["amount", "sum"]}}},
        {"type": "rename_columns", "params": {"mapping": {"k": "key"}}},
        {"type": "handle_nulls", "params": {"fill_stat": {"t": "mean"}, "drop_subset": ["key"]}},
    ],
    "load": {"type": "parquet_minio", "params": {"bucket": "curated"}},
}


def bad(mutator):
    cfg = copy.deepcopy(GOOD); mutator(cfg); return cfg


def test_spec_matches_registry_exactly():
    assert {k: sorted(v) for k, v in SPECS.items()} == registry.available()


def test_schema_is_valid_draft_2020_12():
    Draft202012Validator.check_schema(build_schema())


def test_generated_files_are_up_to_date():
    assert json.loads((ROOT / "schema/pipeline.schema.json").read_text(encoding="utf-8")) == build_schema()
    assert (ROOT / "docs/PIPELINE_CONTRACT.md").read_text(encoding="utf-8") == render_markdown()
    validate_config(json.loads((ROOT / "docs/example_pipeline.json").read_text(encoding="utf-8")))


def test_good_config_passes():
    validate_config(GOOD)


def test_every_shipped_pipeline_is_valid():
    files = glob.glob(str(ROOT / "pipelines/*.yaml"))
    assert files
    for f in files:
        validate_config(load_raw(f))


@pytest.mark.parametrize("mutator, fragment", [
    (lambda c: c.pop("load"), "load"),
    (lambda c: c.__setitem__("extra", 1), "extra"),
    (lambda c: c["extract"].__setitem__("type", "ftp"), "extract/type"),
    (lambda c: c["extract"]["params"].__setitem__("hack", 1), "hack"),
    (lambda c: c["extract"].pop("params"), "params"),
    (lambda c: c["transform"][1]["params"]["columns"].__setitem__("amount", "money"), "money"),
    (lambda c: c["transform"][2]["params"]["conditions"][0].__setitem__("op", "__import__"), "__import__"),
    (lambda c: c["transform"][2]["params"]["conditions"][0].pop("value"), "value"),
    (lambda c: c["transform"][3]["params"].pop("left_on"), "left_on"),
    (lambda c: c["transform"][4]["params"]["aggs"].__setitem__("t", ["amount"]), "aggs"),
    (lambda c: c["transform"][4]["params"]["aggs"].__setitem__("t", ["amount", "eval"]), "eval"),
    (lambda c: c["load"]["params"].__setitem__("dataset", "../evil"), "dataset"),
    (lambda c: c["load"]["params"].__setitem__("compression", "rar"), "rar"),
    (lambda c: c["extract"].update(type="sql", params={"url": "x", "query": "DROP TABLE t"}), "query"),
    (lambda c: c.__setitem__("version", 2), "version"),
])
def test_invalid_configs_are_rejected_with_a_useful_message(mutator, fragment):
    with pytest.raises(ConfigError) as e:
        validate_config(bad(mutator))
    assert fragment in str(e.value)


def test_error_path_points_to_the_failing_step():
    with pytest.raises(ConfigError) as e:
        validate_config(bad(lambda c: c["transform"][1]["params"].pop("columns")))
    assert any(x.startswith("transform/1/params") for x in e.value.errors)


def test_cli_validate_command(tmp_path, capsys):
    ok = tmp_path / "ok.json"; ok.write_text(json.dumps(GOOD))
    # validate đọc YAML; JSON là tập con của YAML nên đọc được
    assert cli.main(["validate", str(ok)]) == 0
    broken = tmp_path / "bad.yaml"; broken.write_text("extract: {type: nope}\n")
    assert cli.main(["validate", str(broken)]) == 1
    assert "load" in capsys.readouterr().out


def test_run_one_refuses_invalid_config_before_touching_data(tmp_path):
    f = tmp_path / "p.yaml"; f.write_text("extract: {type: csv, params: {path: x.csv, hack: 1}}\nload: {type: parquet_minio, params: {bucket: b}}\n")
    with pytest.raises(ConfigError):
        cli.run_one(str(f), "acme", date(2026, 11, 7))


@pytest.mark.parametrize("params", [{"dataset": "../x"}, {"dataset": "a/b"}, {"dataset": ".."}, {"prefix": "../up"}, {"prefix": "a b"}])
def test_loader_rejects_unsafe_paths(params):
    with pytest.raises(ValueError):
        registry.create("loader", "parquet_minio", bucket="b", **params)


def test_run_id_is_validated():
    with pytest.raises(ValueError):
        RunContext("acme", run_id="../x")
