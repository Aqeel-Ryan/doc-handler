"""RateLimiter spacing, max-wait rejection, and thread safety — no real sleeps."""

import threading

import pytest

from marsa.extract.ratelimit import RateLimiter, RateLimitExceeded


class FakeClock:
    """Time only moves when the limiter sleeps."""

    def __init__(self):
        self.now = 1000.0
        self.sleeps: list[float] = []
        self._lock = threading.Lock()

    def __call__(self) -> float:
        return self.now

    def sleep(self, seconds: float) -> None:
        with self._lock:
            self.sleeps.append(seconds)


def make(rpm: float) -> tuple[RateLimiter, FakeClock]:
    clock = FakeClock()
    return RateLimiter(rpm, clock=clock, sleep=clock.sleep), clock


def test_first_call_does_not_wait():
    limiter, clock = make(60)
    limiter.acquire(max_wait=0)
    assert clock.sleeps == []


def test_calls_are_spaced_by_interval():
    limiter, clock = make(30)  # one call every 2s
    for _ in range(3):
        limiter.acquire(max_wait=10)
    assert clock.sleeps == [2.0, 4.0]


def test_slot_frees_up_as_time_passes():
    limiter, clock = make(60)
    limiter.acquire(max_wait=0)
    clock.now += 1.0
    limiter.acquire(max_wait=0)
    assert clock.sleeps == []


def test_fractional_rpm():
    limiter, clock = make(0.5)  # one call every 2 minutes
    limiter.acquire(max_wait=200)
    limiter.acquire(max_wait=200)
    assert clock.sleeps == [120.0]


def test_wait_beyond_max_raises_without_consuming_slot():
    limiter, clock = make(6)  # one call every 10s
    limiter.acquire(max_wait=5)
    with pytest.raises(RateLimitExceeded) as exc_info:
        limiter.acquire(max_wait=5)
    assert exc_info.value.wait_seconds == pytest.approx(10.0)
    # The rejected call didn't push the schedule back.
    clock.now += 10.0
    limiter.acquire(max_wait=0)
    assert clock.sleeps == []


def test_threads_get_distinct_slots():
    limiter, clock = make(60)
    threads = [threading.Thread(target=limiter.acquire, args=(100,)) for _ in range(20)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert sorted(clock.sleeps) == [float(i) for i in range(1, 20)]


def test_rejects_non_positive_rpm():
    with pytest.raises(ValueError):
        RateLimiter(0)
