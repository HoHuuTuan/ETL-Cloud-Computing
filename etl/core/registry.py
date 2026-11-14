"""Registry + tự động phát hiện plugin.

Thêm module mới = thả 1 file vào extractors/ | transformers/ | loaders/
và gắn @register("ten"). Không phải sửa code lõi.
"""
from __future__ import annotations

import importlib
import pkgutil

_REGISTRY: dict[str, dict[str, type]] = {"extractor": {}, "transformer": {}, "loader": {}}
_PACKAGES = ("etl.extractors", "etl.transformers", "etl.loaders")
_discovered = False


def register(name: str):
    def deco(cls):
        kind = cls.kind
        if kind not in _REGISTRY:
            raise TypeError(f"{cls} phải kế thừa Extractor/Transformer/Loader")
        if name in _REGISTRY[kind]:
            raise ValueError(f"{kind} '{name}' đã được đăng ký")
        cls.name = name
        _REGISTRY[kind][name] = cls
        return cls
    return deco


def discover() -> None:
    global _discovered
    if _discovered:
        return
    for pkg_name in _PACKAGES:
        pkg = importlib.import_module(pkg_name)
        for info in pkgutil.iter_modules(pkg.__path__):
            importlib.import_module(f"{pkg_name}.{info.name}")
    _discovered = True


def available(kind: str | None = None):
    discover()
    if kind:
        return sorted(_REGISTRY[kind])
    return {k: sorted(v) for k, v in _REGISTRY.items()}


def get(kind: str, name: str) -> type:
    discover()
    try:
        return _REGISTRY[kind][name]
    except KeyError:
        raise KeyError(f"Không có {kind} '{name}'. Hiện có: {sorted(_REGISTRY[kind])}") from None


def create(kind: str, name: str, **params):
    return get(kind, name)(**params)
