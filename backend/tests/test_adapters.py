import httpx
import pytest

from app.adapters.embeddings_api import EmbeddingProviderError, OpenAICompatibleEmbeddingProvider
from app.adapters.token_counter import make_token_counter
from app.adapters.tokenizer import bm25_tokenizer


def test_make_token_counter_returns_callable():
    counter = make_token_counter()
    assert counter("") == 0
    assert counter("hello world, this is a test prompt") > 0


def test_bm25_tokenizer_drops_stopwords_and_stems():
    tokens = bm25_tokenizer("Should I go running and doing my workouts for knee_injuries?")
    assert "should" not in tokens
    assert "and" not in tokens
    assert "run" in tokens
    assert "do" in tokens
    assert "workout" in tokens
    assert bm25_tokenizer("injury")[0] in tokens


def test_openai_compatible_embedding_provider_sorts_by_index(monkeypatch):
    class FakeResponse:
        def raise_for_status(self):
            return None

        def json(self):
            # Intentionally out of order to verify index sorting
            return {
                "data": [
                    {"index": 1, "embedding": [0.0, 1.0]},
                    {"index": 0, "embedding": [1.0, 0.0]},
                ]
            }

    monkeypatch.setattr(httpx, "post", lambda *args, **kwargs: FakeResponse())
    provider = OpenAICompatibleEmbeddingProvider(api_key="test-key")
    vectors = provider.embed(["first", "second"])
    assert vectors == [[1.0, 0.0], [0.0, 1.0]]


def test_openai_compatible_embedding_provider_wraps_errors(monkeypatch):
    def fake_post(*args, **kwargs):
        raise httpx.ConnectError("down")

    monkeypatch.setattr(httpx, "post", fake_post)
    provider = OpenAICompatibleEmbeddingProvider(api_key="test-key")
    with pytest.raises(EmbeddingProviderError):
        provider.embed(["hello"])
