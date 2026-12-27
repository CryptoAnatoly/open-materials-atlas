"""Connector contract, HTTP client and the resumable run loop."""
from __future__ import annotations

import email.utils
import json
import random
import time
import urllib.error
import urllib.parse
import urllib.request
from abc import ABC, abstractmethod
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

import pyarrow as pa

from pipelines.shards import ShardWriter

USER_AGENT = "open-materials-atlas-pipelines/0.1"
RETRYABLE = {408, 425, 429, 500, 502, 503, 504}


@dataclass
class Batch:
    """A bounded chunk of rows plus the cursor to resume from once this chunk is durable."""
    table: pa.Table
    cursor: Any


class Connector(ABC):
    name: str

    @abstractmethod
    def batches(self, cursor: Any) -> Iterator[Batch]:
        """Yield bounded batches starting after `cursor` (None means from the beginning)."""


class RateLimiter:
    def __init__(self, per_second: float, clock: Callable[[], float] = time.monotonic,
                 sleep: Callable[[float], None] = time.sleep) -> None:
        self.interval, self._clock, self._sleep, self._next = 1 / per_second, clock, sleep, 0.0

    def wait(self) -> None:
        now = self._clock()
        if now < self._next:
            self._sleep(self._next - now)
        self._next = max(now, self._next) + self.interval


def retry_after_seconds(value: str | None) -> float | None:
    if not value:
        return None
    try:
        return max(0.0, float(value))
    except ValueError:
        try:
            when = email.utils.parsedate_to_datetime(value)
        except ValueError:
            return None
        return max(0.0, (when - datetime.now(UTC)).total_seconds())


class SourceError(RuntimeError):
    """A source refused a request. The message carries its own explanation."""


class HttpClient:
    """Small JSON client: paced, retried with jittered backoff, honours Retry-After, caps response size."""

    def __init__(self, per_second: float = 5, retries: int = 6, timeout: float = 60,
                 max_bytes: int = 64 * 1024 * 1024, opener: Callable[..., Any] = urllib.request.urlopen,
                 sleep: Callable[[float], None] = time.sleep) -> None:
        self.limiter = RateLimiter(per_second, sleep=sleep)
        self.retries, self.timeout, self.max_bytes, self._open, self._sleep = retries, timeout, max_bytes, opener, sleep

    def get_json(self, url: str, params: dict[str, Any] | None = None) -> Any:
        if params:
            url = f"{url}?{urllib.parse.urlencode(params)}"
        if not url.startswith("https://"):
            raise ValueError("only https sources are allowed")
        request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
        for attempt in range(self.retries + 1):
            self.limiter.wait()
            wait = min(60.0, 2**attempt) * (0.5 + random.random() / 2)
            try:
                with self._open(request, timeout=self.timeout) as response:
                    body = response.read(self.max_bytes + 1)
                if len(body) > self.max_bytes:
                    raise ValueError("response exceeds max_bytes; request smaller pages")
                return json.loads(body)
            except urllib.error.HTTPError as err:
                if err.code not in RETRYABLE or attempt == self.retries:
                    # The service's own explanation, such as a missing key, is the useful part.
                    detail = err.read(500).decode("utf-8", "replace") if err.fp else ""
                    host = urllib.parse.urlsplit(url).hostname
                    raise SourceError(f"{host} answered {err.code}: {detail or err.reason}") from err
                hinted = retry_after_seconds(err.headers.get("Retry-After"))
                wait = wait if hinted is None else hinted
            except (urllib.error.URLError, TimeoutError):
                if attempt == self.retries:
                    raise
            self._sleep(wait)
        raise AssertionError("unreachable")


def run(connector: Connector, writer: ShardWriter, *, commit_rows: int = 1_000_000,
        max_rows: int | None = None) -> dict:
    """Stream a connector into shards, committing every `commit_rows` rows. Safe to re-run after a crash."""
    pending = seen = 0
    cursor = writer.cursor
    for batch in connector.batches(cursor):
        writer.write(batch.table)
        cursor = batch.cursor
        pending += batch.table.num_rows
        seen += batch.table.num_rows
        if pending >= commit_rows:
            writer.commit(cursor)
            pending = 0
        if max_rows is not None and seen >= max_rows:
            break
    writer.commit(cursor)
    return writer.finalize()
