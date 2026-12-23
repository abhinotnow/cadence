import os
from collections import Counter
from typing import Any


class PresidioNERDetector:
    """Optional Microsoft Presidio adapter implementing PrivacyGate's NERDetector protocol.

    Set SPACY_MODEL=en_core_web_sm for memory-constrained deployments (e.g. 512 MB free tier).
    Defaults to en_core_web_lg.
    """

    def __init__(self, language: str = "en", entities: list[str] | None = None, model_name: str | None = None) -> None:
        try:
            from presidio_analyzer import AnalyzerEngine  # type: ignore[import-not-found]
            from presidio_analyzer.nlp_engine import NlpEngineProvider  # type: ignore[import-not-found]
            from presidio_anonymizer import AnonymizerEngine  # type: ignore[import-not-found]
        except ImportError as exc:
            raise RuntimeError(
                "Presidio is not installed. Run: uv add presidio-analyzer presidio-anonymizer"
            ) from exc

        self._language = language
        self._entities = entities or ["PERSON", "LOCATION", "MEDICAL_LICENSE", "NRP"]
        spacy_model = model_name or os.getenv("SPACY_MODEL", "en_core_web_lg")
        nlp_engine = NlpEngineProvider(
            nlp_configuration={
                "nlp_engine_name": "spacy",
                "models": [{"lang_code": language, "model_name": spacy_model}],
            }
        ).create_engine()
        self._analyzer: Any = AnalyzerEngine(nlp_engine=nlp_engine, supported_languages=[language])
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
