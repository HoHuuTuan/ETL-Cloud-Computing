"""HỢP ĐỒNG CẤU HÌNH PIPELINE (nguồn sự thật duy nhất).

Từ SPECS này sinh ra:
  - schema/pipeline.schema.json   (JSON Schema draft 2020-12, cho Người 3 làm form/validate ở frontend)
  - docs/PIPELINE_CONTRACT.md     (tài liệu tham số từng module)
  - validate_config()             (engine kiểm tra cấu hình trước khi chạy)
Sửa/thêm module => sửa SPECS rồi chạy:  python -m etl.devtools.gen_contract
Test sẽ báo lỗi nếu quên sinh lại hoặc SPECS lệch với registry.
"""
from __future__ import annotations

from jsonschema import Draft202012Validator

S = {"type": "string"}
STR_LIST = {"type": "array", "items": S, "minItems": 1}
STR_OR_LIST = {"oneOf": [S, STR_LIST]}

_MINIO_CONN = {
    "endpoint": {**S, "description": "host:port của MinIO/S3. Bỏ trống = lấy từ biến môi trường MINIO_ENDPOINT."},
    "access_key": {**S, "description": "Khuyến nghị dùng ${MINIO_ACCESS_KEY}, không ghi thẳng khoá vào cấu hình."},
    "secret_key": {**S, "description": "Khuyến nghị dùng ${MINIO_SECRET_KEY}."},
    "secure": {"type": "boolean", "description": "true = HTTPS."},
}

CAST_TYPES = ["int", "integer", "float", "double", "str", "string", "bool", "boolean",
              "datetime", "timestamp", "date"]
FILTER_OPS = ["eq", "ne", "gt", "ge", "lt", "le", "in", "not_in", "is_null", "not_null", "contains"]
AGG_FUNCS = ["sum", "mean", "min", "max", "count", "nunique", "first", "last", "median", "std"]

# required: tham số bắt buộc | extra: ràng buộc thêm ở mức params
SPECS: dict[str, dict[str, dict]] = {
    "extractor": {
        "csv": {
            "title": "Đọc file CSV",
            "required": ["path"],
            "properties": {
                "path": {**S, "description": "Đường dẫn file CSV."},
                "sep": {**S, "default": ",", "description": "Ký tự phân tách cột."},
                "encoding": {**S, "default": "utf-8"},
                "dtype": {"type": "object", "additionalProperties": S,
                          "description": "Ép kiểu lúc đọc: {cột: kiểu pandas}."},
                "usecols": {**STR_LIST, "description": "Chỉ đọc các cột này."},
            },
        },
        "json": {
            "title": "Đọc file JSON / JSON Lines",
            "required": ["path"],
            "properties": {
                "path": {**S, "description": "Đường dẫn file JSON."},
                "lines": {"type": "boolean", "default": False, "description": "true nếu là JSON Lines (mỗi dòng một object)."},
                "record_path": {**STR_OR_LIST, "description": "Khoá (hoặc đường khoá lồng nhau) chứa danh sách bản ghi."},
                "encoding": {**S, "default": "utf-8"},
            },
        },
        "sql": {
            "title": "Đọc từ PostgreSQL / MySQL (SQLAlchemy URL)",
            "required": ["url", "query"],
            "properties": {
                "url": {**S, "description": "vd postgresql+psycopg2://user:pass@host/db hoặc mysql+pymysql://... Dùng ${BIEN_MOI_TRUONG} cho mật khẩu."},
                "query": {**S, "pattern": r"^\s*(?i:select|with)\b",
                          "description": "Chỉ câu SELECT/WITH. Dùng bind param :ten; luôn có sẵn :tenant_id."},
                "params": {"type": "object", "description": "Giá trị cho các bind param bổ sung."},
            },
        },
        "minio": {
            "title": "Đọc 1 object từ MinIO/S3",
            "required": ["bucket", "object_name"],
            "properties": {
                "bucket": S,
                "object_name": {**S, "description": "Khoá object. Có thể dùng {{tenant_id}}."},
                "format": {"enum": ["csv", "json", "jsonl", "parquet"], "description": "Bỏ trống = đoán theo đuôi file."},
                "record_path": {**STR_OR_LIST, "description": "Chỉ dùng khi format=json."},
                **_MINIO_CONN,
            },
        },
    },
    "transformer": {
        "cast_types": {
            "title": "Ép kiểu cột",
            "required": ["columns"],
            "properties": {
                "columns": {"type": "object", "minProperties": 1,
                            "additionalProperties": {"enum": CAST_TYPES},
                            "description": "{tên_cột: kiểu}."},
                "errors": {"enum": ["raise", "coerce"], "default": "raise",
                           "description": "raise = lỗi nếu không ép được; coerce = chuyển thành null."},
            },
        },
        "handle_nulls": {
            "title": "Xử lý giá trị thiếu (thứ tự: fill_stat → fill → drop)",
            "required": [],
            "properties": {
                "fill_stat": {"type": "object", "additionalProperties": {"enum": ["mean", "median", "mode", "min", "max"]},
                              "description": "Điền theo thống kê của cột."},
                "fill": {"type": "object", "description": "Điền giá trị cố định: {cột: giá_trị}."},
                "drop_subset": {**STR_LIST, "description": "Xoá dòng bị null ở các cột này."},
                "drop_how": {"enum": ["any", "all"], "default": "any"},
            },
        },
        "drop_duplicates": {
            "title": "Loại dòng trùng",
            "required": [],
            "properties": {
                "subset": {**STR_LIST, "description": "Cột dùng để xác định trùng. Bỏ trống = mọi cột."},
                "keep": {"enum": ["first", "last", False], "default": "first",
                         "description": "false = bỏ mọi dòng trùng."},
            },
        },
        "rename_columns": {
            "title": "Đổi tên cột",
            "required": ["mapping"],
            "properties": {
                "mapping": {"type": "object", "minProperties": 1, "additionalProperties": S,
                            "description": "{tên_cũ: tên_mới}."},
            },
        },
        "filter_rows": {
            "title": "Lọc dòng (các điều kiện kết hợp bằng AND)",
            "required": ["conditions"],
            "properties": {
                "conditions": {
                    "type": "array", "minItems": 1,
                    "items": {
                        "type": "object", "required": ["column", "op"], "additionalProperties": False,
                        "properties": {
                            "column": S,
                            "op": {"enum": FILTER_OPS},
                            "value": {"description": "Bắt buộc, trừ is_null / not_null. in / not_in nhận danh sách."},
                        },
                        "allOf": [
                            {"if": {"required": ["op"], "properties": {"op": {"enum": ["is_null", "not_null"]}}},
                             "else": {"required": ["value"]}},
                            {"if": {"required": ["op"], "properties": {"op": {"enum": ["in", "not_in"]}}},
                             "then": {"properties": {"value": {"type": "array"}}}},
                        ],
                    },
                },
            },
        },
        "join": {
            "title": "Join với một nguồn khác",
            "required": ["right"],
            "extra": {"anyOf": [{"required": ["on"]}, {"required": ["left_on", "right_on"]}]},
            "properties": {
                "right": {"$ref": "#/$defs/extractorStep",
                          "description": "Nguồn bên phải: một bước extractor {type, params}."},
                "on": {**STR_OR_LIST, "description": "Cột khoá chung. Hoặc dùng left_on + right_on."},
                "left_on": STR_OR_LIST,
                "right_on": STR_OR_LIST,
                "how": {"enum": ["left", "inner", "right", "outer"], "default": "left"},
                "suffixes": {"type": "array", "items": S, "minItems": 2, "maxItems": 2,
                             "default": ["", "_right"], "description": "Hậu tố khi trùng tên cột."},
            },
        },
        "aggregate": {
            "title": "Gom nhóm và tính toán",
            "required": ["group_by", "aggs"],
            "properties": {
                "group_by": STR_LIST,
                "aggs": {"type": "object", "minProperties": 1,
                         "additionalProperties": {"type": "array", "minItems": 2, "maxItems": 2,
                                                  "prefixItems": [S, {"enum": AGG_FUNCS}]},
                         "description": "{tên_cột_kết_quả: [cột_nguồn, hàm]}."},
            },
        },
    },
    "loader": {
        "parquet_minio": {
            "title": "Ghi Parquet vào MinIO/S3 theo tenant_id/năm/tháng/ngày",
            "required": ["bucket"],
            "properties": {
                "bucket": {**S, "description": "Tự tạo nếu chưa có."},
                "dataset": {**S, "pattern": r"^[A-Za-z0-9_][A-Za-z0-9_.-]*$", "default": "data",
                            "description": "Tên file (không gồm đuôi). Chỉ chữ, số, _ . -"},
                "prefix": {**S, "pattern": r"^[A-Za-z0-9_/-]*$", "default": "",
                           "description": "Thư mục đứng trước tenant_id."},
                "compression": {"enum": ["snappy", "gzip", "brotli", "zstd", "lz4", "none"], "default": "snappy"},
                **_MINIO_CONN,
            },
        },
    },
}
_STEP_DEF = {"extractor": "extractorStep", "transformer": "transformerStep", "loader": "loaderStep"}


def _params_schema(spec: dict) -> dict:
    p = {"type": "object", "properties": spec["properties"], "additionalProperties": False}
    if spec["required"]:
        p["required"] = spec["required"]
    p.update(spec.get("extra", {}))
    return p


def _step_schema(kind: str) -> dict:
    names = list(SPECS[kind])
    rules = []
    for name, spec in SPECS[kind].items():
        then = {"properties": {"params": _params_schema(spec)}}
        if spec["required"] or spec.get("extra"):
            then["required"] = ["params"]
        rules.append({"if": {"required": ["type"], "properties": {"type": {"const": name}}}, "then": then})
    return {
        "type": "object", "required": ["type"], "additionalProperties": False,
        "properties": {"type": {"enum": names}, "params": {"type": "object"}},
        "allOf": rules,
    }


def build_schema() -> dict:
    return {
        "$schema": "https://json-schema.org/draft/2020-12/schema",
        "$id": "https://etl-saas.example/schema/pipeline.schema.json",
        "title": "Pipeline ETL",
        "description": "Cấu hình một pipeline: 1 extract → n transform (theo thứ tự) → 1 load.",
        "type": "object",
        "required": ["extract", "load"],
        "additionalProperties": False,
        "properties": {
            "version": {"const": 1, "description": "Phiên bản hợp đồng. Hiện là 1."},
            "name": {**S, "description": "Tên hiển thị của pipeline."},
            "extract": {"$ref": "#/$defs/extractorStep"},
            "transform": {"type": "array", "items": {"$ref": "#/$defs/transformerStep"}, "default": []},
            "load": {"$ref": "#/$defs/loaderStep"},
        },
        "$defs": {_STEP_DEF[k]: _step_schema(k) for k in SPECS},
    }


class ConfigError(ValueError):
    def __init__(self, errors: list[str]):
        self.errors = errors
        super().__init__("Cấu hình pipeline không hợp lệ:\n  - " + "\n  - ".join(errors))


def _message(e) -> str:
    if e.validator == "anyOf" and all("required" in sub for sub in e.validator_value):
        options = " hoặc ".join("+".join(sub["required"]) for sub in e.validator_value)
        return f"thiếu tham số, cần một trong các tổ hợp: {options}"
    msg = e.message
    return msg if len(msg) <= 200 else msg[:197] + "..."


def validate_config(cfg: dict) -> None:
    errs = []
    for e in Draft202012Validator(build_schema()).iter_errors(cfg):
        path = "/".join(str(p) for p in e.absolute_path) or "(gốc)"
        errs.append(f"{path}: {_message(e)}")
    if errs:
        raise ConfigError(sorted(set(errs)))


# ---------------- sinh tài liệu markdown ----------------
def _type_str(s: dict) -> str:
    if "$ref" in s:
        return "bước extractor `{type, params}`"
    if "enum" in s:
        return " \\| ".join(f"`{str(v).lower() if isinstance(v, bool) else v}`" for v in s["enum"])
    if "oneOf" in s:
        return " hoặc ".join(_type_str(x) for x in s["oneOf"])
    t = s.get("type", "any")
    if t == "array":
        return f"danh sách {_type_str(s['items'])}" if "items" in s else "danh sách"
    if t == "object":
        return "object"
    return {"string": "chuỗi", "boolean": "true/false"}.get(t, t)


def _default(s: dict) -> str:
    if "default" not in s:
        return ""
    d = s["default"]
    return "`" + (str(d).lower() if isinstance(d, bool) else (repr(d) if isinstance(d, (list, str)) else str(d))) + "`"


def render_markdown() -> str:
    L = ["# Hợp đồng cấu hình pipeline (v1)", "",
         "> Sinh tự động từ `etl/core/contract.py` – **đừng sửa tay**. "
         "File máy đọc: `schema/pipeline.schema.json` (JSON Schema draft 2020-12).", "",
         "## Hình dạng tổng quát", "", "```json",
         '{ "version": 1, "name": "ten_pipeline",', '  "extract":   { "type": "...", "params": { } },',
         '  "transform": [ { "type": "...", "params": { } } ],',
         '  "load":      { "type": "...", "params": { } } }', "```", "",
         "- `transform` chạy **tuần tự** từ trên xuống. Có thể rỗng.",
         "- Mỗi bước là `{type, params}`. `params` có thể bỏ nếu module không có tham số bắt buộc.",
         "- Tham số lạ bị **từ chối** (additionalProperties = false).",
         "- Chuỗi có thể chứa `${BIEN_MOI_TRUONG}` (bí mật, do server nạp) và `{{tenant_id}}`, `{{run_date}}` (server thay theo lần chạy). "
         "Chỉ dùng placeholder ở trường kiểu chuỗi.",
         "- Frontend **không** gửi `client`/`engine` (đối tượng Python, chỉ dùng khi test).", ""]
    titles = {"extractor": "Extract (`extract.type`)", "transformer": "Transform (`transform[].type`)",
              "loader": "Load (`load.type`)"}
    for kind, mods in SPECS.items():
        L += [f"## {titles[kind]}", ""]
        for name, spec in mods.items():
            L += [f"### `{name}` – {spec['title']}", "", "| Tham số | Kiểu | Bắt buộc | Mặc định | Mô tả |", "|---|---|---|---|---|"]
            for pn, ps in spec["properties"].items():
                req = "có" if pn in spec["required"] else ""
                L.append(f"| `{pn}` | {_type_str(ps)} | {req} | {_default(ps)} | {ps.get('description', '')} |")
            if spec.get("extra"):
                L += ["", "Ràng buộc thêm: cần `on`, **hoặc** cả `left_on` và `right_on`."]
            L.append("")
    return "\n".join(L).rstrip() + "\n"
