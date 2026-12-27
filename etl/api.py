
from __future__ import annotations

import io
import json
import math
import os
import re
import tempfile
import unicodedata
from urllib.parse import quote, unquote, urlparse

import pandas as pd
import requests
from fastapi import Depends, FastAPI, File, Form, HTTPException, Request, UploadFile, status
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel

from etl.auth.service import (LoginRequest, RegisterRequest, TokenOut, UserOut, current_user, login_user,
                              register_user, user_out)
from etl.auth.store import AuthStore, get_auth_store
from etl.core import registry
from etl.core.autoclean import missing_fill_params, numeric_casts
from etl.core.base import RunContext
from etl.extractors.api_extractor import check_public_url



app = FastAPI(title="ETL API")
app.add_middleware(CORSMiddleware, allow_origins=["http://localhost:5173"], allow_methods=["*"], allow_headers=["*"],
                   expose_headers=["Content-Disposition"])


class Step(BaseModel):
    type: str
    params: dict = {}


class TransformRequest(BaseModel):
    table: dict
    steps: list[Step]


class TableRequest(BaseModel):
    table: dict


class ExportRequest(BaseModel):
    table: dict
    format: str = "csv"  # csv | json | jsonl | xlsx
    name: str = ""


class UrlRequest(BaseModel):
    url: str


def _null(v) -> bool:
    return v is None or v is pd.NA or v is pd.NaT or (isinstance(v, float) and math.isnan(v))


def _to_frame(table: dict) -> tuple[pd.DataFrame, dict[str, str]]:
    rows = table.get("rows") or []
    data, types = {}, {}
    for c in table.get("columns") or []:
        name, typ = c["name"], c.get("type", "string")
        vals = [None if _null(r.get(name)) else r.get(name) for r in rows]
        if typ == "int":
            s = pd.Series(vals, dtype="Int64")
        elif typ == "float":
            s = pd.Series(vals, dtype="float64")
        elif typ == "bool":
            s = pd.Series(vals, dtype="boolean")
        elif typ in ("datetime", "date"):
            if any(isinstance(v, (int, float)) for v in vals):  # mili-giây (định dạng cũ)
                s = pd.to_datetime(pd.Series(vals, dtype="float64"), unit="ms")
            else:
                s = pd.to_datetime(pd.Series(vals, dtype="object"))
        else:
            typ, s = "string", pd.Series(vals, dtype="object")
        data[name], types[name] = s, typ
    return pd.DataFrame(data, index=pd.RangeIndex(len(rows))), types


def _type_of(s: pd.Series, before: str | None) -> str:
    if pd.api.types.is_bool_dtype(s):
        return "bool"
    if pd.api.types.is_integer_dtype(s):
        return "int"
    if pd.api.types.is_float_dtype(s):
        return "float"
    if pd.api.types.is_datetime64_any_dtype(s):
        return "date" if before == "date" else "datetime"
    return "string"


def _round_float_columns(df: pd.DataFrame, types: dict[str, str], decimals: int = 3) -> pd.DataFrame:
    """Round every float column in the cleaned result to the requested precision."""
    for column in df.columns:
        if types.get(column) == "float":
            df[column] = df[column].round(decimals)
    return df


def _time_format(s: pd.Series, typ: str) -> str:
    """Cột ngày, hoặc cột ngày giờ mà mọi giá trị đều lúc 00:00:00, thì chỉ ghi phần ngày."""
    if typ == "date":
        return "%Y-%m-%d"
    d = s.dropna()
    return "%Y-%m-%d" if d.empty or (d == d.dt.normalize()).all() else "%Y-%m-%d %H:%M:%S"


def _json(v, typ: str, fmt: str | None = None):
    if _null(v):
        return None
    if typ in ("datetime", "date"):
        return pd.Timestamp(v).strftime(fmt or "%Y-%m-%d %H:%M:%S")
    if typ == "int":
        return int(v)
    if typ == "float":
        return float(v)
    if typ == "bool":
        return bool(v)
    return v.item() if hasattr(v, "item") else v


def _to_table(df: pd.DataFrame, types: dict[str, str]) -> dict:
    cols = list(df.columns)
    fmts = {c: _time_format(df[c], types[c]) for c in cols if types[c] in ("datetime", "date")}
    lists = {c: df[c].tolist() for c in cols}
    return {
        "columns": [{"name": c, "type": types[c], "nulls": int(df[c].isna().sum()),
                     "distinct": int(df[c].nunique(dropna=True))} for c in cols],
        "rows": [{c: _json(lists[c][i], types[c], fmts.get(c)) for c in cols} for i in range(len(df))],
    }


def _apply(df: pd.DataFrame, types: dict[str, str], step: Step, ctx: RunContext):
    """Chạy một bước (transformer trong etl/transformers) và cập nhật kiểu cột."""
    df = registry.create("transformer", step.type, **step.params).transform(df, ctx)
    if step.type == "rename_columns":
        types = {step.params["mapping"].get(c, c): t for c, t in types.items()}
    if step.type == "cast_types":
        types = {**types, **step.params["columns"]}
    return df, {c: _type_of(df[c], types.get(c)) for c in df.columns}



@app.get("/api/transformers")
def transformers():
    """Các bước xử lý backend đang có (etl/transformers)."""
    return registry.available("transformer")


@app.post("/api/transform")
def transform(req: TransformRequest):
    """Chạy lần lượt các bước lên bảng, trả về bảng kết quả."""
    df, types = _to_frame(req.table)
    ctx = RunContext(tenant_id="web")
    for configured in req.steps:
        params = dict(configured.params)
        # Frontend chọn một bảng đã tải lên làm vế phải của join. Chuyển wire
        # format {columns, rows} thành DataFrame trước khi tạo transformer.
        if configured.type == "join" and "right_table" in params:
            params["right"] = _to_frame(params.pop("right_table"))[0]
        step = Step(type=configured.type, params=params)
        try:
            df, types = _apply(df, types, step, ctx)
        except Exception as e:  # noqa: BLE001
            raise HTTPException(status_code=400, detail=f"{step.type}: {e}") from e
    df = _round_float_columns(df, types)
    return {"table": _to_table(df, types)}


NA_VALUES = ["#N/A", "#N/A N/A", "#NA", "-1.#IND", "-1.#QNAN", "-NaN", "-nan", "1.#IND", "1.#QNAN", "<NA>",
             "N/A", "NA", "NULL", "NaN", "None", "n/a", "nan", "null"]


@app.post("/api/clean")
def clean(req: TableRequest, user: dict = Depends(current_user)):
    df, types = _to_frame(req.table)
    ctx = RunContext(tenant_id=user["tenant_id"])
    done: list[dict] = []

    def run(type_: str, params: dict):
        nonlocal df, types
        step = Step(type=type_, params=params)
        df, types = _apply(df, types, step, ctx)
        done.append(step.model_dump())

    try:
        run("normalize_values", {"strip_whitespace": True, "na_values": NA_VALUES, "drop_empty_columns": list(df.columns)})
        # Excel and mixed-content columns can arrive as text even when most
        # values are numeric. Detect those before filling missing values.
        for c, typ in numeric_casts(df, types).items():
            run("cast_types", {"columns": {c: typ}, "errors": "coerce"})
        for c in [c for c, t in types.items() if t == "string"]:
            for params in ({"columns": {c: "date"}, "errors": "raise", "day_first_columns": [c]},
                           {"columns": {c: "bool"}, "errors": "raise"}):
                try:
                    run("cast_types", params)
                    break
                except Exception:  # noqa: BLE001 - không ép được: thử kiểu khác / giữ văn bản
                    pass
        run("drop_duplicates", {"keep": "first"})
        if len(df.columns):
            fill_stat, fill = missing_fill_params(df, types)
            run("handle_nulls", {"fill_stat": fill_stat, "fill": fill,
                                  "drop_subset": list(df.columns), "drop_how": "all"})
        df = _round_float_columns(df, types)
    except Exception as e:  # noqa: BLE001
        raise HTTPException(status_code=400, detail=f"Không làm sạch được dữ liệu: {e}") from e
    return {"steps": done, "table": _to_table(df, types)}



def _numeric_columns(df: pd.DataFrame) -> pd.DataFrame:
    """CSV được đọc dạng văn bản; chỉ đổi sang số những cột toàn số và không có số 0 ở đầu
    (giữ nguyên số điện thoại, mã) hoặc dãy số quá dài (số tài khoản, mã vạch)."""
    for c in df.columns:
        s = df[c].dropna().astype(str).str.strip()
        if s.empty or s.str.match(r"^[-+]?0\d").any() or s.str.contains(r"\d{16,}").any():
            continue
        num = pd.to_numeric(s, errors="coerce")
        if num.notna().all():
            df[c] = pd.to_numeric(df[c], errors="coerce")
    return df


OLD_EXCEL = "Tệp .xls (Excel 97-2003) chưa được hỗ trợ. Hãy mở bằng Excel và lưu lại dạng .xlsx rồi nhập lại."


@app.post("/api/extract")
async def extract(file: UploadFile = File(...), record_path: str = Form(""), sheet: str = Form(""),
                  user: dict = Depends(current_user)):
    name = file.filename or ""
    ext = os.path.splitext(name)[1].lower()
    data = await file.read()
    if ext == ".xls" or data[:8] == b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1":
        raise HTTPException(status_code=400, detail=OLD_EXCEL)
    extra: dict = {}
    if ext in (".xlsx", ".xlsm") or data[:2] == b"PK":
        kind, fmt, params = "excel", "excel", {"sheet": sheet or None}
    elif ext in (".json", ".jsonl", ".ndjson"):
        kind, fmt = "json", ("jsonl" if ext != ".json" else "json")
        params = {"lines": fmt == "jsonl", "record_path": [k.strip() for k in record_path.split(".") if k.strip()] or None}
    else:
        kind, fmt, params = "csv", "csv", {"sep": None, "dtype": str}  # tự nhận , ; tab |
    fd, path = tempfile.mkstemp(suffix=ext)
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
        ctx = RunContext(tenant_id=user["tenant_id"])
        try:
            ex = registry.create("extractor", kind, path=path, **params)
            df = ex.extract(ctx)
        except UnicodeDecodeError:  # tệp không phải UTF-8: thử bảng mã tiếng Việt của Windows
            ex = registry.create("extractor", kind, path=path, encoding="cp1258", **params)
            df = ex.extract(ctx)
        if kind == "excel":
            sheets = ex.sheets()
            extra = {"sheets": sheets, "sheet": params["sheet"] or sheets[0]}
    except Exception as e:  # noqa: BLE001 - báo lý do cho người dùng
        raise HTTPException(status_code=400, detail=f"Không đọc được tệp {name}: {e}") from e
    finally:
        os.remove(path)
    if kind == "csv":
        df = _numeric_columns(df)
    types = {c: _type_of(df[c], None) for c in df.columns}
    return {"table": _to_table(df, types), "format": fmt, **extra}


@app.post("/api/fetch-url")
def fetch_url(req: UrlRequest, user: dict = Depends(current_user)):
    """Tải tệp từ địa chỉ http(s) giúp trình duyệt (tránh lỗi CORS); chặn địa chỉ nội bộ như api extractor."""
    u = req.url.strip().strip("\"'")
    try:
        check_public_url(u)
        res = requests.get(u, timeout=30)
        res.raise_for_status()
    except Exception as e:  # noqa: BLE001
        raise HTTPException(status_code=400, detail=f"Không tải được: {e}") from e
    name = unquote(urlparse(u).path.rsplit("/", 1)[-1]) or "du_lieu.csv"
    if not re.search(r"\.[A-Za-z]+$", name):
        name += ".csv"
    return Response(content=res.content, media_type="application/octet-stream",
                    headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quote(name)}"})



def _slug(s: str) -> str:
    s = unicodedata.normalize("NFD", s or "").replace("đ", "d").replace("Đ", "D")
    s = "".join(ch for ch in s if unicodedata.category(ch) != "Mn").lower()
    return re.sub(r"^_+|_+$", "", re.sub(r"[^a-z0-9_-]+", "_", s))


@app.post("/api/export")
def export(req: ExportRequest, user: dict = Depends(current_user)):
    """Ghi bảng ra tệp CSV (UTF-8 có BOM) / JSON / JSON Lines / Excel và trả về để tải xuống."""
    fmt = req.format.lower()
    if fmt not in ("csv", "json", "jsonl", "xlsx"):
        raise HTTPException(status_code=400, detail=f"Định dạng không hỗ trợ: {req.format}")
    df, types = _to_frame(req.table)
    table = _to_table(df, types)  # giá trị đã chuẩn hoá (ngày giờ dạng chuỗi)
    if fmt == "xlsx":
        buf = io.BytesIO()
        try:
            df.to_excel(buf, index=False, engine="openpyxl")
        except Exception as e:  # noqa: BLE001 - vd. quá 1.048.576 dòng
            raise HTTPException(status_code=400, detail=f"Không ghi được Excel: {e}") from e
        body, media = buf.getvalue(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    elif fmt == "csv":
        out = pd.DataFrame(table["rows"], columns=[c["name"] for c in table["columns"]])
        for c in table["columns"]:
            if c["type"] == "bool":
                out[c["name"]] = out[c["name"]].map(lambda v: "" if v is None else ("True" if v else "False"))
        body, media = out.to_csv(index=False, lineterminator="\r\n").encode("utf-8-sig"), "text/csv; charset=utf-8"
    elif fmt == "json":
        body, media = (json.dumps(table["rows"], ensure_ascii=False, indent=2) + "\n").encode(), "application/json"
    else:
        body = "".join(json.dumps(r, ensure_ascii=False) + "\n" for r in table["rows"]).encode()
        media = "application/x-ndjson"
    name = f"{_slug(req.name) or 'du_lieu_sach'}.{fmt}"
    return Response(content=body, media_type=media,
                    headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quote(name)}"})


@app.post("/api/auth/register", response_model=TokenOut, status_code=status.HTTP_201_CREATED, tags=["auth"])
def register(req: RegisterRequest, store: AuthStore = Depends(get_auth_store)):
    return register_user(req, store)


@app.post("/api/auth/login", response_model=TokenOut, tags=["auth"])
def login(req: LoginRequest, store: AuthStore = Depends(get_auth_store)):
    return login_user(req, store)


@app.get("/api/auth/me", response_model=UserOut, tags=["auth"])
def me(user: dict = Depends(current_user)):
    return user_out(user)


@app.post("/api/auth/logout", status_code=status.HTTP_204_NO_CONTENT, tags=["auth"])
def logout():
    """JWT không lưu phía server nên không có gì để huỷ; frontend xoá token."""


@app.exception_handler(RequestValidationError)
async def validation_error(request: Request, exc: RequestValidationError):
    if request.url.path.startswith("/api/auth/"):
        return JSONResponse(status_code=422, content={"detail": "Dữ liệu gửi lên không hợp lệ."})
    return await request_validation_exception_handler(request, exc)
