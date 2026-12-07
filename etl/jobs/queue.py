"""Hàng đợi job (producer-consumer). Tin nhắn chỉ chứa job_id + tenant_id; cấu hình nằm trong PostgreSQL.

Giao hàng at-least-once: tin nhắn lấy ra nằm trong danh sách 'processing' cho tới khi ack. Worker chết giữa chừng
-> hết visibility timeout -> requeue_stale() trả tin nhắn về hàng đợi -> job không bị mất. Vì có thể giao 2 lần,
việc chạy phải idempotent (xem Worker + JobStore.claim).
"""
from __future__ import annotations

import json
import threading
import time
import uuid
from abc import ABC, abstractmethod
from collections import deque
from dataclasses import dataclass

from redis.exceptions import TimeoutError as TimeoutError_


@dataclass
class Message:
    payload: dict      # {"job_id", "tenant_id", "mid"}
    raw: str           # chuỗi gốc, dùng làm "biên nhận" khi ack

    @property
    def job_id(self) -> str:
        return self.payload["job_id"]

    @property
    def tenant_id(self) -> str:
        return self.payload["tenant_id"]


def _encode(job_id: str, tenant_id: str) -> str:
    return json.dumps({"job_id": job_id, "tenant_id": tenant_id, "mid": uuid.uuid4().hex}, sort_keys=True)


class Queue(ABC):
    @abstractmethod
    def push(self, job_id: str, tenant_id: str, delay: float = 0) -> None: ...
    @abstractmethod
    def pop(self, timeout: float = 5) -> Message | None: ...
    @abstractmethod
    def ack(self, msg: Message) -> None: ...
    @abstractmethod
    def touch(self, msg: Message, extra: float) -> None:
        """Gia hạn visibility timeout (job chạy lâu)."""
    @abstractmethod
    def dead_letter(self, msg: Message, reason: str) -> None: ...
    @abstractmethod
    def requeue_stale(self) -> int:
        """Trả các tin nhắn của worker đã chết về hàng đợi. Trả về số tin được trả lại."""
    @abstractmethod
    def dead_letters(self) -> list[dict]: ...
    @abstractmethod
    def requeue_dead(self, job_id: str) -> bool: ...
    @abstractmethod
    def sizes(self) -> dict: ...


class MemoryQueue(Queue):
    """Trong bộ nhớ: dùng cho test và chạy thử một tiến trình. `clock` có thể thay để test thời gian."""

    def __init__(self, visibility_timeout: float = 300, clock=time.time):
        self.vt, self.clock = visibility_timeout, clock
        self._lock = threading.Lock()
        self._pending: deque[str] = deque()
        self._delayed: list[tuple[float, str]] = []
        self._processing: dict[str, float] = {}
        self._dead: list[dict] = []

    def push(self, job_id, tenant_id, delay=0):
        raw = _encode(job_id, tenant_id)
        with self._lock:
            if delay > 0:
                self._delayed.append((self.clock() + delay, raw))
            else:
                self._pending.append(raw)

    def _promote(self):
        now = self.clock()
        due = [x for x in self._delayed if x[0] <= now]
        self._delayed = [x for x in self._delayed if x[0] > now]
        self._pending.extend(raw for _, raw in sorted(due))

    def pop(self, timeout=5):
        end = time.time() + timeout
        while True:
            with self._lock:
                self._promote()
                if self._pending:
                    raw = self._pending.popleft()
                    self._processing[raw] = self.clock() + self.vt
                    return Message(json.loads(raw), raw)
            if time.time() >= end:
                return None
            time.sleep(min(0.02, max(0, end - time.time())))

    def ack(self, msg):
        with self._lock:
            self._processing.pop(msg.raw, None)

    def touch(self, msg, extra):
        with self._lock:
            if msg.raw in self._processing:
                self._processing[msg.raw] = self.clock() + extra

    def dead_letter(self, msg, reason):
        with self._lock:
            self._processing.pop(msg.raw, None)
            self._dead.append({"payload": msg.payload, "reason": reason, "ts": self.clock()})

    def requeue_stale(self):
        now, n = self.clock(), 0
        with self._lock:
            for raw, deadline in list(self._processing.items()):
                if deadline < now:
                    del self._processing[raw]
                    self._pending.append(raw)
                    n += 1
        return n

    def dead_letters(self):
        with self._lock:
            return list(self._dead)

    def requeue_dead(self, job_id):
        with self._lock:
            for d in self._dead:
                if d["payload"]["job_id"] == job_id:
                    self._dead.remove(d)
                    self._pending.append(_encode(job_id, d["payload"]["tenant_id"]))
                    return True
        return False

    def sizes(self):
        with self._lock:
            return {"pending": len(self._pending), "delayed": len(self._delayed),
                    "processing": len(self._processing), "dead": len(self._dead)}


class RedisQueue(Queue):
    """Redis (managed hoặc container). Cấu trúc khoá (tiền tố `prefix`):
        pending  LIST   job chờ chạy        delayed  ZSET  job chờ tới giờ (retry backoff), điểm = thời điểm chạy
        processing LIST job đã lấy, chưa ack    leases HASH  tin nhắn -> hạn visibility timeout
        dead     LIST   dead-letter queue
    Cần Redis >= 6.2 (lệnh LMOVE/BLMOVE).
    """

    def __init__(self, client=None, url: str | None = None, prefix: str = "etl:queue", visibility_timeout: float = 300):
        if client is None:
            import redis
            # socket_timeout phải LỚN HƠN thời gian chờ của BLMOVE (poll_timeout), nếu không lệnh chờ job sẽ
            # bị ngắt kết nối đúng lúc hàng đợi trống (mặc định của redis-py chỉ 5 giây).
            client = redis.Redis.from_url(url or "redis://localhost:6379/0", decode_responses=True,
                                          socket_timeout=65, socket_connect_timeout=5, health_check_interval=30)
        self.r, self.vt = client, visibility_timeout
        self.k = {n: f"{prefix}:{n}" for n in ("pending", "delayed", "processing", "leases", "dead")}

    def push(self, job_id, tenant_id, delay=0):
        raw = _encode(job_id, tenant_id)
        if delay > 0:
            self.r.zadd(self.k["delayed"], {raw: time.time() + delay})
        else:
            self.r.lpush(self.k["pending"], raw)

    def _promote(self):
        for raw in self.r.zrangebyscore(self.k["delayed"], 0, time.time()):
            if self.r.zrem(self.k["delayed"], raw):   # chỉ một worker thắng việc chuyển tin
                self.r.lpush(self.k["pending"], raw)

    def pop(self, timeout=5):
        self._promote()
        try:
            raw = self.r.blmove(self.k["pending"], self.k["processing"], max(1, int(timeout)), "RIGHT", "LEFT")
        except TimeoutError_:   # client tự cấu hình socket_timeout ngắn hơn: coi như hàng đợi trống
            return None
        if raw is None:
            return None
        # Nếu worker chết ngay giữa LMOVE và HSET, requeue_stale sẽ cấp lease rồi hết hạn sau -> vẫn không mất tin.
        self.r.hset(self.k["leases"], raw, time.time() + self.vt)
        return Message(json.loads(raw), raw)

    def ack(self, msg):
        self.r.lrem(self.k["processing"], 1, msg.raw)
        self.r.hdel(self.k["leases"], msg.raw)

    def touch(self, msg, extra):
        self.r.hset(self.k["leases"], msg.raw, time.time() + extra)

    def dead_letter(self, msg, reason):
        self.r.lpush(self.k["dead"], json.dumps({"payload": msg.payload, "reason": reason, "ts": time.time()}))
        self.ack(msg)

    def requeue_stale(self):
        now, n = time.time(), 0
        for raw in self.r.lrange(self.k["processing"], 0, -1):
            deadline = self.r.hget(self.k["leases"], raw)
            if deadline is None:
                self.r.hset(self.k["leases"], raw, now + self.vt)
            elif float(deadline) < now and self.r.lrem(self.k["processing"], 1, raw):
                self.r.hdel(self.k["leases"], raw)
                self.r.lpush(self.k["pending"], raw)
                n += 1
        return n

    def dead_letters(self):
        return [json.loads(x) for x in self.r.lrange(self.k["dead"], 0, -1)]

    def requeue_dead(self, job_id):
        for raw in self.r.lrange(self.k["dead"], 0, -1):
            d = json.loads(raw)
            if d["payload"]["job_id"] == job_id and self.r.lrem(self.k["dead"], 1, raw):
                self.push(job_id, d["payload"]["tenant_id"])
                return True
        return False

    def sizes(self):
        return {"pending": self.r.llen(self.k["pending"]), "delayed": self.r.zcard(self.k["delayed"]),
                "processing": self.r.llen(self.k["processing"]), "dead": self.r.llen(self.k["dead"])}