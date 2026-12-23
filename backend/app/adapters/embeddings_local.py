import hashlib
from collections import OrderedDict
from threading import Lock
from fastembed import TextEmbedding


def _cache_key(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


class FastEmbedProvider:
    def __init__(
        self,
        model_name: str = "BAAI/bge-small-en-v1.5",
        max_cache_size: int = 512,
    ) -> None:
        self._model = TextEmbedding(model_name=model_name)
        self._max_cache_size = max(0, max_cache_size)
        self._cache: OrderedDict[str, list[float]] = OrderedDict()
        self._lock = Lock()

    def embed(self, texts: list[str]) -> list[list[float]]:
        if not texts:
            return []

        results: list[list[float] | None] = [None] * len(texts)
        missing_texts: list[str] = []
        missing_keys: list[str] = []
        missing_indices: list[int] = []

        with self._lock:
            for idx, text in enumerate(texts):
                key = _cache_key(text)
                cached = self._cache.get(key)
                if cached is not None:
                    self._cache.move_to_end(key)
                    results[idx] = cached
                else:
                    missing_texts.append(text)
                    missing_keys.append(key)
                    missing_indices.append(idx)

        if missing_texts:
            new_vectors = [vec.tolist() for vec in self._model.embed(missing_texts)]
            with self._lock:
                for idx, key, vec in zip(missing_indices, missing_keys, new_vectors):
                    results[idx] = vec
                    if self._max_cache_size > 0:
                        self._cache[key] = vec
                        self._cache.move_to_end(key)
                        while len(self._cache) > self._max_cache_size:
                            self._cache.popitem(last=False)

        return [vec for vec in results if vec is not None]

