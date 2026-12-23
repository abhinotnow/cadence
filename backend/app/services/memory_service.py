from datetime import datetime, timezone
from app.schemas.memory import MemoryCandidate, MemoryItem, MemoryProvenance
from app.storage.memory_store import MemoryStore
import re

def _normalize_text(text: str) -> str:
    # Lowercase, strip punctuation (keep letters/numbers/spaces), collapse whitespace
    cleaned = re.sub(r"[^\w\s]", "", text.lower())
    return " ".join(cleaned.split())

class MemoryService:
    def __init__(self, store: MemoryStore, min_confidence: float = 0.6) -> None:
        self._store = store
        self._min_confidence = min_confidence

    def expire_stale(self, now: datetime | None = None) -> list[MemoryItem]:
        """Mark active memories whose valid_until <= now as 'expired'."""
        current_time = now or datetime.now(timezone.utc)
        expired_items: list[MemoryItem] = []

        for item in self._store.list_all():
            if item.status == "active" and item.valid_until is not None and item.valid_until <= current_time:
                updated = item.model_copy(update={"status": "expired"})
                self._store.upsert(updated)
                expired_items.append(updated)
        return expired_items

    def ingest_candidates(
        self,
        candidates: list[MemoryCandidate],
        provenance: MemoryProvenance,
        now: datetime | None = None,
    ) -> list[MemoryItem]:
        """Filter low-confidence noise, then reinforce or supersede existing memories."""
        current_time = now or datetime.now(timezone.utc)
        mutated_by_id: dict[str, MemoryItem] = {}

        for candidate in candidates:
            if candidate.confidence < self._min_confidence:
                continue

            existing_list = self._store.find_active_by_subject(candidate.subject_key)
            norm_candidate = _normalize_text(candidate.content)
            exact_match = next(
                (m for m in existing_list if _normalize_text(m.content) == norm_candidate),
                None,
            )

            if existing_list and (candidate.operation == "reinforce" or (candidate.operation == "add" and exact_match is not None)):
                target = exact_match or existing_list[0]
                reinforced = target.model_copy(
                    update={
                        "reinforcement_count": target.reinforcement_count + 1,
                        "last_accessed_at": current_time,
                        "confidence": max(target.confidence, candidate.confidence),
                        "valid_until": candidate.valid_until if candidate.valid_until is not None else target.valid_until,
                    }
                )
                self._store.upsert(reinforced)
                mutated_by_id[reinforced.id] = reinforced

                for extra in existing_list:
                    if extra.id != target.id:
                        superseded = extra.model_copy(
                            update={"status": "superseded", "superseded_by": reinforced.id}
                        )
                        self._store.upsert(superseded)
                        mutated_by_id[superseded.id] = superseded
                continue

            new_item = MemoryItem(
                category=candidate.category,
                subject_key=candidate.subject_key,
                content=candidate.content,
                scope=candidate.scope,
                confidence=candidate.confidence,
                valid_until=candidate.valid_until,
                created_at=current_time,
                valid_from=current_time,
                last_accessed_at=current_time,
                provenance=provenance,
            )
            for match in existing_list:
                superseded = match.model_copy(
                    update={"status": "superseded", "superseded_by": new_item.id}
                )
                self._store.upsert(superseded)
                mutated_by_id[superseded.id] = superseded

            self._store.upsert(new_item)
            mutated_by_id[new_item.id] = new_item

        return list(mutated_by_id.values())