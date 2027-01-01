import pytest

from etl.core import registry
from etl.core.base import Extractor, Loader, Transformer, RunContext


def test_all_builtin_modules_registered():
    av = registry.available()
    assert av["extractor"] == ["api", "csv", "excel", "json", "minio", "s3_csv", "sql"]
    assert av["transformer"] == ["aggregate", "cast_types", "drop_duplicates", "filter_rows",
                                 "handle_nulls", "join", "normalize_values", "rename_columns"]
    assert av["loader"] == ["parquet_minio", "parquet_s3"]


def test_every_module_shares_the_same_interface():
    base = {"extractor": (Extractor, "extract"), "transformer": (Transformer, "transform"),
            "loader": (Loader, "load")}
    for kind, names in registry.available().items():
        for n in names:
            cls = registry.get(kind, n)
            assert issubclass(cls, base[kind][0])
            assert callable(getattr(cls, base[kind][1]))
            assert cls.name == n and cls.kind == kind


def test_unknown_module_raises():
    with pytest.raises(KeyError):
        registry.create("extractor", "khong_ton_tai")


def test_duplicate_registration_rejected():
    with pytest.raises(ValueError):
        registry.register("csv")(type("X", (Extractor,), {"extract": lambda s, c: None}))


@pytest.mark.parametrize("bad", ["", "../evil", "a/b", "x" * 65])
def test_tenant_id_validation(bad):
    with pytest.raises(ValueError):
        RunContext(tenant_id=bad)
