import re
from typing import Protocol
from pydantic import BaseModel, Field


class RedactionReport(BaseModel):
    sanitized_text: str
    redacted_counts: dict[str, int] = Field(default_factory=dict)


class NERDetector(Protocol):
    """Free-text PII detector hook (e.g. Microsoft Presidio / spaCy)."""

    def redact(self, text: str) -> tuple[str, dict[str, int]]: ...


class PrivacyGate:
    EMAIL_RE = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")
    URL_RE = re.compile(r"https?://[^\s,;)>\]]+")
    API_KEY_RE = re.compile(
        r"\b(?:sk-[A-Za-z0-9_-]{16,}|gsk_[A-Za-z0-9_-]{16,}|Bearer\s+[A-Za-z0-9._-]{16,})\b"
    )
    # Tightly bounded phone pattern so ISO dates (2026-12-23) and UUIDs aren't mangled.
    # Matches e.g. +81-90-1234-5678, (555) 123-4567, 555-123-4567, 090 1234 5678.
    PHONE_RE = re.compile(
        r"(?<![A-Za-z0-9-])(?:\+\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)[\s.-]?|\d{2,3}[\s.-])\d{3,4}[\s.-]\d{4}(?![A-Za-z0-9-])"
    )

    def __init__(self, ner_detector: NERDetector | None = None) -> None:
        self._ner_detector = ner_detector

    def redact_structured_pii(self, text: str) -> RedactionReport:
        counts: dict[str, int] = {}
        sanitized = text

        patterns = (
            ("email", self.EMAIL_RE, "[REDACTED_EMAIL]"),
            ("url", self.URL_RE, "[REDACTED_URL]"),
            ("secret", self.API_KEY_RE, "[REDACTED_SECRET]"),
            ("phone", self.PHONE_RE, "[REDACTED_PHONE]"),
        )
        for label, pattern, replacement in patterns:
            sanitized, n = pattern.subn(replacement, sanitized)
            if n > 0:
                counts[label] = n

        if self._ner_detector is not None:
            sanitized, ner_counts = self._ner_detector.redact(sanitized)
            for label, n in ner_counts.items():
                if n > 0:
                    counts[label] = counts.get(label, 0) + n

        return RedactionReport(sanitized_text=sanitized, redacted_counts=counts)

    def frame_untrusted(self, text: str, tag: str = "user_data") -> str:
        # Neutralize literal opening/closing <tag> sequences (case-insensitive)
        # so untrusted text cannot break out of its passive-data delimiter.
        tag_re = re.compile(rf"<\s*(/?)\s*{re.escape(tag)}(?=[\s>/])[^>]*>", re.IGNORECASE)
        escaped = tag_re.sub(lambda m: f"&lt;{m.group(1)}{tag}&gt;", text)
        return f"<{tag}>\n{escaped}\n</{tag}>"
