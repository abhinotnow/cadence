"""Optional multilingual PII NER adapter powered by GLiNER.

Implements PrivacyGate's `NERDetector` protocol using `urchade/gliner_multi_pii-v1`,
which handles lowercase names, non-Western names, and Japanese text far better than
English-only spaCy `en_core_web_lg`.
"""

from collections import Counter
from typing import Any

DEFAULT_GLINER_MODEL = "urchade/gliner_multi_pii-v1"
DEFAULT_PII_LABELS = [
    "person",
    "location",
    "city",
    "street address",
    "organization",
    "phone number",
    "email",
]


class GLiNERNERDetector:
    def __init__(
        self,
        model_name: str = DEFAULT_GLINER_MODEL,
        labels: list[str] | None = None,
        threshold: float = 0.4,
    ) -> None:
        try:
            from gliner import GLiNER  # type: ignore[import-not-found]
        except ImportError as exc:
            raise RuntimeError("GLiNER is not installed. Run: uv add gliner") from exc

        self._model: Any = GLiNER.from_pretrained(model_name)
        self._labels = labels or list(DEFAULT_PII_LABELS)
        self._threshold = threshold

    def redact(self, text: str) -> tuple[str, dict[str, int]]:
        if not text.strip():
            return text, {}

        raw_entities: list[dict[str, Any]] = self._model.predict_entities(
            text,
            self._labels,
            threshold=self._threshold,
        )
        if not raw_entities:
            return text, {}

        # Sort highest score first to drop overlapping spans cleanly, then replace right-to-left
        # so string offsets never shift during substitution.
        chosen: list[dict[str, Any]] = []
        for ent in sorted(raw_entities, key=lambda e: float(e.get("score", 0.0)), reverse=True):
            start = int(ent["start"])
            end = int(ent["end"])
            if end <= start:
                continue
            if any(not (end <= int(c["start"]) or start >= int(c["end"])) for c in chosen):
                continue
            chosen.append(ent)

        chosen.sort(key=lambda e: int(e["start"]), reverse=True)
        sanitized = text
        counts: Counter[str] = Counter()
        for ent in chosen:
            start = int(ent["start"])
            end = int(ent["end"])
            label = str(ent["label"]).lower().replace(" ", "_")
            sanitized = f"{sanitized[:start]}<{label.upper()}>{sanitized[end:]}"
            counts[label] += 1

        return sanitized, dict(counts)
