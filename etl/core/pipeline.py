from __future__ import annotations

import logging

import pandas as pd

from etl.core import registry
from etl.core.base import Extractor, Loader, RunContext, Transformer

log = logging.getLogger("etl.pipeline")


class Pipeline:
    def __init__(self, extractor: Extractor, transformers: list[Transformer], loader: Loader):
        self.extractor, self.transformers, self.loader = extractor, transformers, loader

    @classmethod
    def from_config(cls, cfg: dict) -> "Pipeline":
        """cfg = {extract:{type,params}, transform:[{type,params}...], load:{type,params}}"""
        def build(kind, node):
            return registry.create(kind, node["type"], **node.get("params", {}))
        return cls(
            build("extractor", cfg["extract"]),
            [build("transformer", t) for t in cfg.get("transform", [])],
            build("loader", cfg["load"]),
        )

    def run(self, ctx: RunContext) -> str:
        df: pd.DataFrame = self.extractor.extract(ctx)
        log.info("[%s] extract %s: %d dòng", ctx.tenant_id, self.extractor, len(df))
        for t in self.transformers:
            df = t.transform(df, ctx)
            log.info("[%s] transform %s: %d dòng", ctx.tenant_id, t, len(df))
        path = self.loader.load(df, ctx)
        log.info("[%s] load -> %s", ctx.tenant_id, path)
        return path
