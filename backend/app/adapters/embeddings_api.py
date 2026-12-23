import httpx


class EmbeddingProviderError(Exception):
    """Raised when an external embedding request fails or returns invalid data."""


class OpenAICompatibleEmbeddingProvider:
    """Batched OpenAI-compatible /embeddings adapter (OpenAI, Together, Ollama, etc.)."""

    def __init__(
        self,
        api_key: str,
        model: str = "text-embedding-3-small",
        base_url: str = "https://api.openai.com/v1",
        timeout: float = 30.0,
    ) -> None:
        self._api_key = api_key
        self._model = model
        self._base_url = base_url.rstrip("/")
        self._timeout = timeout

    def embed(self, texts: list[str]) -> list[list[float]]:
        if not texts:
            return []
        url = f"{self._base_url}/embeddings"
        headers = {
            "Authorization": f"Bearer {self._api_key}",
            "Content-Type": "application/json",
        }
        payload = {"model": self._model, "input": texts}
        try:
            response = httpx.post(url, headers=headers, json=payload, timeout=self._timeout)
            response.raise_for_status()
            data = response.json()
            items = sorted(data["data"], key=lambda row: row["index"])
            vectors = [row["embedding"] for row in items]
            if len(vectors) != len(texts):
                raise EmbeddingProviderError(
                    f"Expected {len(texts)} embeddings, received {len(vectors)}"
                )
            return vectors
        except (httpx.HTTPError, KeyError, TypeError, ValueError) as exc:
            raise EmbeddingProviderError(f"Embedding request failed: {exc}") from exc
