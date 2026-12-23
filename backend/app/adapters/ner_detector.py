from collections import Counter
from typing import Any


class PresidioNERDetector:
    """Optional Microsoft Presidio adapter implementing PrivacyGate's NERDetector protocol.

    Install optional deps: `pip install presidio-analyzer presidio-anonymizer`
    plus a spaCy model (e.g. `python -m spacy download en_core_web_sm`).
    """

    def __init__(self, language: str = "en", entities: list[str] | None = None) -> None:
        try:
            from presidio_analyzer import AnalyzerEngine  # type: ignore[import-not-found]
            from presidio_anonymizer import AnonymizerEngine  # type: ignore[import-not-found]
        except ImportError as exc:
            raise RuntimeError(
                "Presidio is not installed. Run: uv add presidio-analyzer presidio-anonymizer"
            ) from exc

        self._language = language
        self._entities = entities or ["PERSON", "LOCATION", "MEDICAL_LICENSE", "NRP"]
        self._analyzer: Any = AnalyzerEngine()
        self._anonymizer: Any = AnonymizerEngine()

    def redact(self, text: str) -> tuple[str, dict[str, int]]:
        results: list[Any] = self._analyzer.analyze(
            text=text,
            language=self._language,
            entities=self._entities,
        )
        if not results:
            return text, {}

        counts: dict[str, int] = dict(Counter(str(r.entity_type).lower() for r in results))
        anonymized: Any = self._anonymizer.anonymize(text=text, analyzer_results=results)
        return str(anonymized.text), counts
