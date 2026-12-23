from typing import Protocol
from app.schemas.memory import MemoryItem


class MemoryStore(Protocol):
    def list_all(self) -> list[MemoryItem]: ...
    def get_by_id(self, memory_id: str) -> MemoryItem | None: ...
    def find_active_by_subject(self, subject_key: str) -> list[MemoryItem]: ...
    def upsert(self, item: MemoryItem) -> MemoryItem: ...
    def delete(self, memory_id: str) -> bool: ...


class InMemoryStore:
    def __init__(self, initial_items: list[MemoryItem] | None = None) -> None:
        self._items: dict[str, MemoryItem] = {}
        if initial_items is not None:
            for item in initial_items:
                self._items[item.id] = item 

    def list_all(self) -> list[MemoryItem]:
        res = []
        for memory in self._items.values():
            res.append(memory)
        return res

    def get_by_id(self, memory_id: str) -> MemoryItem | None:
        res = self._items.get(memory_id, None)
        return res

    def find_active_by_subject(self, subject_key: str) -> list[MemoryItem]:
        normalized = subject_key.strip().lower().replace(" ", "_")
        res = []
        for item in self._items.values():
            if item.subject_key == normalized and item.status == "active":
                res.append(item)
        return res

    def upsert(self, item: MemoryItem) -> MemoryItem:
        self._items[item.id] = item
        return self._items[item.id]

    def delete(self, memory_id: str) -> bool:
        exists = self._items.get(memory_id, None)
        if exists is not None:
            del self._items[memory_id]
            return True
        else:
            return False