import threading

import fakeredis
import redis

from etl.jobs import JobStore, MemoryQueue, RedisQueue, Worker, WorkerConfig


def test_redis_pop_treats_socket_timeout_as_empty_queue():
    """Lỗi thực tế: BLMOVE chờ 5s trùng socket_timeout 5s -> TimeoutError làm worker sập khi hàng đợi trống."""
    q = RedisQueue(client=fakeredis.FakeRedis(decode_responses=True))
    q.r.blmove = lambda *a, **k: (_ for _ in ()).throw(redis.exceptions.TimeoutError("Timeout reading from socket"))
    assert q.pop(5) is None


def test_default_client_socket_timeout_exceeds_blocking_wait(monkeypatch):
    seen = {}
    monkeypatch.setattr(redis.Redis, "from_url", classmethod(lambda cls, url, **kw: seen.update(kw) or fakeredis.FakeRedis()))
    RedisQueue(url="redis://x")
    assert seen["socket_timeout"] > 5 + 30   # luôn lớn hơn poll_timeout thông dụng


def test_run_forever_survives_queue_errors(tmp_path):
    store = JobStore(f"sqlite:///{tmp_path/'j.db'}"); store.init_db()
    stop, calls = threading.Event(), []
    class Flaky(MemoryQueue):
        def pop(self, timeout=5):
            calls.append(1)
            if len(calls) == 1:
                raise redis.exceptions.ConnectionError("redis chập chờn")
            stop.set()
            return None
    w = Worker(store, Flaky(), WorkerConfig(worker_id="w", poll_timeout=0.05, sweep_interval=999, error_pause=0.01))
    w.run_forever(stop)       # trước đây: exception thoát luôn vòng lặp
    assert len(calls) == 2