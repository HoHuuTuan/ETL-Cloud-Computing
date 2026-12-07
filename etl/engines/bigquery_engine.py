"""Optional BigQuery SQL adapter using Application Default Credentials."""
from __future__ import annotations

from etl.engines.base import EngineAdapter


class BigQueryEngine(EngineAdapter):
    name = "bigquery"

    def __init__(self, project=None, dataset=None, client=None, location=None):
        try:
            from google.cloud import bigquery
        except ImportError as exc:
            raise RuntimeError("Install google-cloud-bigquery to use BigQuery") from exc
        self.bigquery = bigquery
        self.client = client or bigquery.Client(project=project, location=location)
        self.dataset = dataset
        if not dataset:
            raise ValueError("BigQueryEngine requires a dataset for temporary tables")
        self._temp_tables = []

    @staticmethod
    def _q(name):
        return "`" + str(name).replace("`", "\\`") + "`"

    def _stage(self, frame):
        import uuid
        table_id = f"{self.client.project}.{self.dataset}._etl_stage_{uuid.uuid4().hex}"
        self.client.load_table_from_dataframe(frame, table_id).result()
        self._temp_tables.append(table_id)
        return f"`{table_id}`"

    def _query(self, query, params=()):
        config = self.bigquery.QueryJobConfig(query_parameters=list(params))
        return self.client.query(query, job_config=config).to_dataframe()

    def transform(self, df, steps):
        """Stage a pandas frame and run SQL transforms, returning the final result as pandas."""
        current = self._stage(df)
        for step in steps:
            kind, p = step["type"], step.get("params", {})
            params, query = [], None
            if kind == "filter_rows":
                clauses = []
                for i, cond in enumerate(p["conditions"]):
                    col, op, val = self._q(cond["column"]), cond["op"], cond.get("value")
                    if op in ("is_null", "not_null"):
                        clauses.append(f"{col} IS {'NOT ' if op == 'not_null' else ''}NULL")
                    elif op in ("in", "not_in"):
                        if not val:
                            clauses.append("FALSE" if op == "in" else "TRUE")
                        else:
                            clauses.append(f"{col} {'NOT ' if op == 'not_in' else ''}IN UNNEST(@p{i})")
                            sample = next((x for x in val if x is not None), "")
                            typ = "BOOL" if isinstance(sample, bool) else "INT64" if isinstance(sample, int) else "FLOAT64" if isinstance(sample, float) else "STRING"
                            params.append(self.bigquery.ArrayQueryParameter(f"p{i}", typ, val))
                    else:
                        sqlop = {"eq":"=", "ne":"!=", "gt":">", "gte":">=", "ge":">=",
                                 "lt":"<", "lte":"<=", "le":"<=", "contains":"LIKE"}.get(op)
                        if sqlop is None: raise ValueError(f"Unsupported BigQuery filter operation: {op}")
                        if op == "contains": val = f"%{val}%"
                        clauses.append(f"{col} {sqlop} @p{i}")
                        typ = "BOOL" if isinstance(val, bool) else "INT64" if isinstance(val, int) else "FLOAT64" if isinstance(val, float) else "STRING"
                        params.append(self.bigquery.ScalarQueryParameter(f"p{i}", typ, val))
                query = f"SELECT * FROM {current} WHERE " + " AND ".join(clauses)
            elif kind == "drop_duplicates":
                subset = p.get("subset") or list(df.columns)
                keys = ", ".join(self._q(c) for c in subset)
                query = f"SELECT * FROM {current} QUALIFY ROW_NUMBER() OVER (PARTITION BY {keys} ORDER BY 1) = 1"
            elif kind == "cast_types":
                types = {"int":"INT64", "integer":"INT64", "float":"FLOAT64", "double":"FLOAT64",
                         "str":"STRING", "string":"STRING", "bool":"BOOL", "boolean":"BOOL",
                         "datetime":"TIMESTAMP", "timestamp":"TIMESTAMP", "date":"DATE"}
                fields = []
                for name in df.columns:
                    typ = p.get("columns", {}).get(name)
                    if typ is None: fields.append(self._q(name)); continue
                    if typ not in types: raise ValueError(f"Unsupported BigQuery cast type: {typ}")
                    fn = "SAFE_CAST" if p.get("errors") == "coerce" else "CAST"
                    fields.append(f"{fn}({self._q(name)} AS {types[typ]}) AS {self._q(name)}")
                query = f"SELECT {', '.join(fields)} FROM {current}"
            elif kind == "handle_nulls":
                fields, values = [], []
                for name in df.columns:
                    if name in p.get("fill", {}):
                        fields.append(f"COALESCE({self._q(name)}, @f{len(values)}) AS {self._q(name)}")
                        values.append(self.bigquery.ScalarQueryParameter(f"f{len(values)}", "STRING", str(p["fill"][name])))
                    else:
                        fields.append(self._q(name))
                query = f"SELECT {', '.join(fields)} FROM {current}"
                params.extend(values)
                for name, method in p.get("fill_stat", {}).items():
                    fn = {"mean":"AVG", "median":"APPROX_QUANTILES", "min":"MIN", "max":"MAX"}.get(method)
                    if fn is None: raise ValueError(f"Unsupported BigQuery null statistic: {method}")
                    aggregate = f"{fn}({self._q(name)})"
                    if method == "median": aggregate = f"APPROX_QUANTILES({self._q(name)}, 2)[OFFSET(1)]"
                    value = self._query(f"SELECT {aggregate} AS v FROM ({query})", params)["v"].iloc[0]
                    df[name] = df[name].fillna(value)
                    current = self._stage(df)
                    query = None
                subset = p.get("drop_subset", [])
                if subset:
                    joiner = " AND " if p.get("drop_how", "any") == "all" else " OR "
                    where = joiner.join(f"{self._q(c)} IS NULL" for c in subset)
                    query = f"SELECT * FROM {current} WHERE NOT ({where})"
            elif kind == "join":
                right_df = p.get("_right_dataframe")
                if right_df is None: raise ValueError("BigQuery join requires a materialized right input")
                right = self._stage(right_df)
                how = p.get("how", "left").upper()
                if p.get("on"):
                    left_keys = p["on"] if isinstance(p["on"], list) else [p["on"]]
                    right_keys = left_keys
                else:
                    left_keys = p["left_on"] if isinstance(p["left_on"], list) else [p["left_on"]]
                    right_keys = p["right_on"] if isinstance(p["right_on"], list) else [p["right_on"]]
                on = " AND ".join(f"l.{self._q(a)} = r.{self._q(b)}" for a, b in zip(left_keys, right_keys))
                left_cols, right_cols = list(df.columns), list(right_df.columns)
                suffixes = p.get("suffixes", ["", "_right"])
                projections = [f"l.{self._q(c)}" + (f" AS {self._q(c + suffixes[0])}" if c in right_cols and suffixes[0] else "") for c in left_cols]
                for col in right_cols:
                    if p.get("on") and col in left_keys: continue
                    output = col + suffixes[1] if col in left_cols else col
                    projections.append(f"r.{self._q(col)} AS {self._q(output)}")
                query = f"SELECT {', '.join(projections)} FROM {current} l {how} JOIN {right} r ON {on}"
            elif kind == "aggregate":
                groups = p["group_by"]
                funcs = {"mean":"AVG", "avg":"AVG", "sum":"SUM", "min":"MIN", "max":"MAX", "count":"COUNT"}
                aggs = []
                for out, (col, fn) in p["aggs"].items():
                    sqlfn = funcs.get(fn)
                    if sqlfn is None: raise ValueError(f"Unsupported BigQuery aggregate: {fn}")
                    aggs.append(f"{sqlfn}({self._q(col)}) AS {self._q(out)}")
                fields = [self._q(c) for c in groups] + aggs
                group_sql = " GROUP BY " + ", ".join(self._q(c) for c in groups) if groups else ""
                query = f"SELECT {', '.join(fields)} FROM {current}{group_sql}"
            elif kind == "rename_columns":
                query = f"SELECT * FROM {current}"
            else:
                raise NotImplementedError(f"Unsupported BigQuery transformer: {kind}")

            if query is not None:
                result = self._query(query, params)
                if kind == "rename_columns": result = result.rename(columns=p["mapping"])
                df = result
                current = self._stage(result)
        return self._query(f"SELECT * FROM {current}")

    def close(self):
        for table_id in self._temp_tables:
            self.client.delete_table(table_id, not_found_ok=True)
        self._temp_tables.clear()
