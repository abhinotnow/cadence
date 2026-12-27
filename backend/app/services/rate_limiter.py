"""Lightweight in-memory sliding-window + daily cap rate limiter for POST /chat."""

import time
from collections import defaultdict, deque
from datetime import datetime, timezone
from threading import Lock


class RateLimiter:
    def __init__(
        self,
        per_minute_limit: int = 20,
        daily_global_cap: int = 200,
    ) -> None:
        self._per_minute_limit = max(1, per_minute_limit)
        self._daily_global_cap = max(1, daily_global_cap)
        self._hits: dict[str, deque[float]] = defaultdict(deque)
        self._daily_date = self._today_utc()
        self._daily_count = 0
        self._lock = Lock()

    @staticmethod
    def _today_utc() -> str:
        return datetime.now(timezone.utc).date().isoformat()

    def check_and_record(self, client_key: str, now: float | None = None) -> tuple[bool, int, str]:
        """Return (allowed, retry_after_seconds, reason)."""
        ts = now if now is not None else time.monotonic()
        today = self._today_utc()
        with self._lock:
            if today != self._daily_date:
                self._daily_date = today
                self._daily_count = 0

            if self._daily_count >= self._daily_global_cap:
                return False, 3600, "Daily demo chat limit reached. Please try again tomorrow."

            window = self._hits[client_key]
            cutoff = ts - 60.0
            while window and window[0] <= cutoff:
                window.popleft()

            # Periodically prune stale client buckets so _hits stays bounded in RAM
            if len(self._hits) > 256:
                stale_keys = [
                    key for key, hits in self._hits.items()
                    if key != client_key and (not hits or hits[-1] <= cutoff)
                ]
                for key in stale_keys:
                    del self._hits[key]

            if len(window) >= self._per_minute_limit:
                retry_after = max(1, int(60.0 - (ts - window[0])) + 1)
                return False, retry_after, "Too many chat requests. Please wait a moment and retry."

            window.append(ts)
            self._daily_count += 1
            return True, 0, ""

    def reset(self) -> None:
        with self._lock:
            self._hits.clear()
            self._daily_date = self._today_utc()
            self._daily_count = 0
