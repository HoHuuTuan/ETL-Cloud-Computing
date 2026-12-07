import ipaddress
import socket
import time
from urllib.parse import urlparse

import pandas as pd
import requests

from etl.core.base import Extractor
from etl.core.registry import register
from etl.extractors.json_extractor import parse_json

_RETRY_STATUS = {429, 500, 502, 503, 504}


class ApiError(Exception):
    """Lỗi gọi API. `transient=True` -> worker nên thử lại (mạng, 429, 5xx); False -> lỗi vĩnh viễn (4xx)."""
    def __init__(self, msg, transient=False):
        super().__init__(msg)
        self.transient = transient


def _resolve(host: str) -> list[str]:
    return [ai[4][0] for ai in socket.getaddrinfo(host, None)]


def check_public_url(url: str, allow_private: bool = False) -> None:
    """Chặn SSRF: chỉ http/https và không cho gọi vào địa chỉ nội bộ (localhost, 10.x, 169.254.x...)."""
    u = urlparse(url)
    if u.scheme not in ("http", "https") or not u.hostname:
        raise ValueError(f"url không hợp lệ (chỉ http/https): {url!r}")
    if allow_private:
        return
    for ip in _resolve(u.hostname):
        a = ipaddress.ip_address(ip.split("%")[0])
        if a.is_private or a.is_loopback or a.is_link_local or a.is_reserved or a.is_multicast:
            raise ValueError(f"url trỏ tới địa chỉ nội bộ bị chặn: {u.hostname} -> {ip}")


def _dig(data, path):
    """Lấy giá trị theo đường khoá 'a.b.c' (hoặc list khoá)."""
    for k in ([path] if isinstance(path, str) and "." not in path else (path.split(".") if isinstance(path, str) else path)):
        if not isinstance(data, dict) or k not in data:
            return None
        data = data[k]
    return data


@register("api")
class ApiExtractor(Extractor):
    """Đọc dữ liệu từ REST API (JSON).

    params: url, method='GET', headers={}, params={}, body=None (JSON, cho POST), record_path=None,
            pagination={type: page|offset|next_link, ...}, max_pages=100, timeout=30, max_retries=3,
            backoff=1.0, allow_private=False
    pagination:
      {type: page,   param: 'page',   start: 1, size_param: 'per_page', size: 100}
      {type: offset, param: 'offset', size_param: 'limit', size: 100}
      {type: next_link, path: 'links.next'}   # đường khoá tới URL trang kế tiếp trong JSON
    Bí mật (token) đặt trong headers dưới dạng ${API_TOKEN} – được nạp từ biến môi trường, không lưu trong cấu hình.
    """

    def validate(self):
        self._require("url")
        if self.params.get("method", "GET").upper() not in ("GET", "POST"):
            raise ValueError("api extractor chỉ hỗ trợ GET/POST")
        pg = self.params.get("pagination")
        if pg and pg.get("type") not in ("page", "offset", "next_link"):
            raise ValueError("pagination.type phải là page | offset | next_link")

    # --- gọi HTTP có retry/backoff cho lỗi tạm thời ---
    def _request(self, url, query):
        p = self.params
        allow = p.get("allow_private", False)
        check_public_url(url, allow)
        retries, backoff = int(p.get("max_retries", 3)), float(p.get("backoff", 1.0))
        for attempt in range(retries + 1):
            try:
                r = requests.request(p.get("method", "GET").upper(), url, params=query,
                                     headers=p.get("headers"), json=p.get("body"),
                                     timeout=p.get("timeout", 30), allow_redirects=False)
            except requests.RequestException as e:
                if attempt == retries:
                    raise ApiError(f"không gọi được API: {e}", transient=True) from e
            else:
                if r.status_code in _RETRY_STATUS and attempt < retries:
                    pass
                elif r.status_code in _RETRY_STATUS:
                    raise ApiError(f"API trả {r.status_code}", transient=True)
                elif 300 <= r.status_code < 400:
                    raise ApiError(f"API chuyển hướng ({r.status_code}) không được phép", transient=False)
                elif r.status_code >= 400:
                    raise ApiError(f"API trả {r.status_code}", transient=False)
                else:
                    try:
                        return r.json()
                    except ValueError as e:
                        raise ApiError("API không trả JSON hợp lệ", transient=False) from e
            time.sleep(backoff * 2 ** attempt)

    def _records(self, data):
        rp = self.params.get("record_path")
        if rp:
            data = _dig(data, rp)
            if data is None:
                raise ApiError(f"không có khoá record_path {rp!r} trong phản hồi", transient=False)
        return data if isinstance(data, list) else [data]

    def extract(self, ctx):
        p = self.params
        pg = p.get("pagination")
        base = dict(p.get("params") or {})
        if not pg:
            return parse_json(self._records(self._request(p["url"], base)))
        frames, max_pages, size = [], int(p.get("max_pages", 100)), pg.get("size")
        url, page, offset = p["url"], pg.get("start", 1), 0
        for _ in range(max_pages):
            q = dict(base)
            if pg["type"] == "page":
                q[pg.get("param", "page")] = page
            elif pg["type"] == "offset":
                q[pg.get("param", "offset")] = offset
            if size and pg["type"] != "next_link":
                q[pg.get("size_param", "limit")] = size
            data = self._request(url, q if url == p["url"] else None)
            recs = self._records(data)
            if recs:
                frames.append(parse_json(recs))
            if pg["type"] == "next_link":
                url = _dig(data, pg.get("path", "next"))
                if not url:
                    break
            else:
                if not recs or (size and len(recs) < size):
                    break
                page += 1
                offset += len(recs)
        else:
            raise ApiError(f"vượt quá max_pages={max_pages}; tăng max_pages nếu dữ liệu thật sự lớn", transient=False)
        return pd.concat(frames, ignore_index=True) if frames else pd.DataFrame()
