"""Process-wide requests-per-minute limiter for Jev calls.

Calls are spaced 60/rpm seconds apart: each caller reserves the next free slot
under a lock, then sleeps until it arrives. In-process only — every uvicorn
worker gets its own budget, so with N workers set rpm to (limit / N).
"""

import threading
import time
from collections.abc import Callable


class RateLimitExceeded(Exception):
    """The next free slot is further away than the caller is willing to wait."""

    def __init__(self, wait_seconds: float):
        self.wait_seconds = wait_seconds
        super().__init__(f"next Jev slot is {wait_seconds:.1f}s away")


class RateLimiter:
    def __init__(
        self,
        rpm: float,
        clock: Callable[[], float] = time.monotonic,
        sleep: Callable[[float], None] = time.sleep,
    ):
        if rpm <= 0:
            raise ValueError(f"rpm must be > 0, got {rpm}")
        self.rpm = rpm
        self.interval = 60.0 / rpm
        self._clock = clock
        self._sleep = sleep
        self._lock = threading.Lock()
        self._next_slot = float("-inf")

    def acquire(self, max_wait: float) -> None:
        """Block until this caller's slot. Raises RateLimitExceeded, without
        consuming a slot, if that would take longer than `max_wait` seconds."""
        with self._lock:
            now = self._clock()
            slot = max(now, self._next_slot)
            wait = slot - now
            if wait > max_wait:
                raise RateLimitExceeded(wait)
            self._next_slot = slot + self.interval
        if wait > 0:
            self._sleep(wait)
