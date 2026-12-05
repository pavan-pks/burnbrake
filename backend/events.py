import asyncio
import json
from typing import Any, Optional


class EventBroker:
    """Thread-safe async pub/sub broker for Server-Sent Events (SSE)."""

    def __init__(self) -> None:
        self._subscribers: set[asyncio.Queue[str]] = set()
        self._loop: Optional[asyncio.AbstractEventLoop] = None

    def set_loop(self, loop: asyncio.AbstractEventLoop) -> None:
        self._loop = loop

    def subscribe(self) -> asyncio.Queue[str]:
        queue: asyncio.Queue[str] = asyncio.Queue(maxsize=256)
        self._subscribers.add(queue)
        return queue

    def unsubscribe(self, queue: asyncio.Queue[str]) -> None:
        self._subscribers.discard(queue)

    def _enqueue_all(self, payload: str) -> None:
        for queue in list(self._subscribers):
            if queue.full():
                try:
                    queue.get_nowait()
                except asyncio.QueueEmpty:
                    pass
            try:
                queue.put_nowait(payload)
            except asyncio.QueueFull:
                pass

    def publish(self, event: dict[str, Any]) -> None:
        """Broadcast a JSON event to all connected SSE subscribers."""
        if not self._subscribers:
            return
        payload = json.dumps(event, default=str)
        try:
            running_loop = asyncio.get_running_loop()
            self._enqueue_all(payload)
            if self._loop is None:
                self._loop = running_loop
        except RuntimeError:
            if self._loop is not None and self._loop.is_running():
                self._loop.call_soon_threadsafe(self._enqueue_all, payload)


broker = EventBroker()
