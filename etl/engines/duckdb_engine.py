"""DuckDB adapter for local analytical execution."""
from etl.engines.base import EngineAdapter


class DuckDBEngine(EngineAdapter):
    name = "duckdb"

    def __init__(self, connection=None):
        try:
            import duckdb
        except ImportError as exc:
            raise RuntimeError("Install duckdb to use the DuckDB engine: pip install duckdb") from exc
        self.duckdb = duckdb
        self.con = connection or duckdb.connect(database=":memory:")

    @staticmethod
    def _quote(name):
        return '"' + str(name).replace('"', '""') + '"'

    def read_parquet(self, path):
        return self.con.execute("SELECT * FROM read_parquet(?)", [path]).df()

    def transform(self, df, steps):
        self.con.register("_etl_input", df)
        current = "_etl_input"
        q = self._quote
        casts = {"int":"BIGINT", "integer":"BIGINT", "float":"DOUBLE", "double":"DOUBLE",
                 "str":"VARCHAR", "string":"VARCHAR", "bool":"BOOLEAN", "boolean":"BOOLEAN",
                 "datetime":"TIMESTAMP", "timestamp":"TIMESTAMP", "date":"DATE"}
        for i, step in enumerate(steps):
            kind, p = step["type"], step.get("params", {})
            target = f"_etl_step_{i}"
            if kind == "filter_rows":
                clauses, values = [], []
                for cond in p["conditions"]:
                    col, op, val = q(cond["column"]), cond["op"], cond.get("value")
                    if op in ("is_null", "not_null"):
                        clauses.append(f"{col} IS {'NOT ' if op == 'not_null' else ''}NULL")
                    elif op in ("in", "not_in"):
                        if not val: clauses.append("FALSE" if op == "in" else "TRUE")
                        else:
                            clauses.append(f"{col} {'NOT ' if op == 'not_in' else ''}IN ({','.join(['?']*len(val))})")
                            values.extend(val)
                    else:
                        sqlop = {"eq":"=", "ne":"!=", "gt":">", "gte":">=", "ge":">=",
                                 "lt":"<", "lte":"<=", "le":"<=", "contains":"LIKE"}.get(op)
                        if sqlop is None: raise ValueError(f"Unsupported DuckDB filter operation: {op}")
                        if op == "contains": val = f"%{val}%"
                        clauses.append(f"{col} {sqlop} ?")
                        values.append(val)
                result = self.con.execute(f'SELECT * FROM {q(current)} WHERE ' + " AND ".join(clauses), values).df()
            elif kind == "drop_duplicates":
                subset = p.get("subset") or list(df.columns)
                partition = ", ".join(q(c) for c in subset)
                result = self.con.execute(
                    f'SELECT * FROM {q(current)} QUALIFY ROW_NUMBER() OVER (PARTITION BY {partition}) = 1'
                ).df()
            elif kind == "cast_types":
                columns = []
                for name in df.columns:
                    typ = p.get("columns", {}).get(name)
                    if typ is None:
                        columns.append(q(name))
                        continue
                    if typ not in casts: raise ValueError(f"Unsupported DuckDB cast type: {typ}")
                    fn = "TRY_CAST" if p.get("errors") == "coerce" else "CAST"
                    columns.append(f'{fn}({q(name)} AS {casts[typ]}) AS {q(name)}')
                result = self.con.execute(f'SELECT {", ".join(columns)} FROM {q(current)}').df()
            elif kind == "handle_nulls":
                columns = [q(c) for c in df.columns]
                values = []
                for name, value in p.get("fill", {}).items():
                    columns[df.columns.get_loc(name)] = f'COALESCE({q(name)}, ?) AS {q(name)}'
                    values.append(value)
                result = self.con.execute(f'SELECT {", ".join(columns)} FROM {q(current)}', values).df()
                for name, method in p.get("fill_stat", {}).items():
                    fn = {"mean":"AVG", "median":"MEDIAN", "mode":"MODE", "min":"MIN", "max":"MAX"}.get(method)
                    if fn is None: raise ValueError(f"Unsupported null statistic: {method}")
                    scalar = self.con.execute(f'SELECT {fn}({q(name)}) FROM result').fetchone()[0]
                    result[name] = result[name].fillna(scalar)
                    self.con.register("_etl_null_filled", result)
                    result = self.con.execute('SELECT * FROM "_etl_null_filled"').df()
                if p.get("drop_subset"):
                    subset = p["drop_subset"]
                    joiner = " AND " if p.get("drop_how", "any") == "all" else " OR "
                    predicate = joiner.join(f'{q(c)} IS NULL' for c in subset)
                    self.con.register("_etl_null_drop", result)
                    result = self.con.execute(f'SELECT * FROM "_etl_null_drop" WHERE NOT ({predicate})').df()
            elif kind == "join":
                right = p.get("_right_dataframe")
                if right is None: raise ValueError("DuckDB join requires a materialized right input")
                self.con.register("_etl_right", right)
                how = p.get("how", "left").upper()
                if p.get("on"):
                    keys = p["on"] if isinstance(p["on"], list) else [p["on"]]
                    using = ", ".join(q(c) for c in keys)
                    sql = f'SELECT * FROM {q(current)} {how} JOIN _etl_right USING ({using})'
                else:
                    left = p["left_on"] if isinstance(p["left_on"], list) else [p["left_on"]]
                    right_keys = p["right_on"] if isinstance(p["right_on"], list) else [p["right_on"]]
                    on = " AND ".join(f'l.{q(a)} = r.{q(b)}' for a, b in zip(left, right_keys))
                    sql = f'SELECT * FROM {q(current)} l {how} JOIN _etl_right r ON {on}'
                result = self.con.execute(sql).df()
            elif kind == "aggregate":
                funcs = {"sum":"SUM", "mean":"AVG", "avg":"AVG", "min":"MIN", "max":"MAX", "count":"COUNT"}
                aggs = []
                for out, (column, fn) in p["aggs"].items():
                    sqlfn = funcs.get(fn)
                    if sqlfn is None: raise ValueError(f"Unsupported DuckDB aggregate: {fn}")
                    aggs.append(f'{sqlfn}({q(column)}) AS {q(out)}')
                groups = p["group_by"]
                cols = [q(c) for c in groups] + aggs
                group_sql = " GROUP BY " + ", ".join(q(c) for c in groups) if groups else ""
                result = self.con.execute(f'SELECT {", ".join(cols)} FROM {q(current)}{group_sql}').df()
            elif kind == "rename_columns":
                renames = ", ".join(f"{q(a)} AS {q(b)}" for a, b in p["mapping"].items())
                result = self.con.execute(f'SELECT * RENAME ({renames}) FROM {q(current)}').df()
            else:
                raise NotImplementedError(f"Unsupported DuckDB transformer: {kind}")
            self.con.register(target, result)
            current = target
        return self.con.execute(f'SELECT * FROM {q(current)}').df()

    def close(self):
        self.con.close()
