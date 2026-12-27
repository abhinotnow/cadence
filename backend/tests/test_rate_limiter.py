from fastapi.testclient import TestClient

from app.main import _CHAT_LIMITER, _INSPECT_LIMITER, app, get_llm_provider
from app.providers.base import LLMResult
from app.providers.mock_provider import MockLLMProvider
from app.services.rate_limiter import RateLimiter


def test_rate_limiter_per_minute_and_daily_cap():
    limiter = RateLimiter(per_minute_limit=2, daily_global_cap=3)
    assert limiter.check_and_record("ip1", now=100.0)[0] is True
    assert limiter.check_and_record("ip1", now=110.0)[0] is True
    allowed, retry_after, reason = limiter.check_and_record("ip1", now=120.0)
    assert allowed is False
    assert retry_after >= 1
    assert "Too many" in reason

    # Different IP allowed until daily global cap is hit
    assert limiter.check_and_record("ip2", now=125.0)[0] is True
    allowed_cap, _, cap_reason = limiter.check_and_record("ip2", now=190.0)
    assert allowed_cap is False
    assert "Daily" in cap_reason


def test_rate_limiter_slides_window_after_60_seconds():
    limiter = RateLimiter(per_minute_limit=1, daily_global_cap=10)
    assert limiter.check_and_record("ip1", now=10.0)[0] is True
    assert limiter.check_and_record("ip1", now=30.0)[0] is False
    assert limiter.check_and_record("ip1", now=71.0)[0] is True


def test_chat_endpoint_returns_429_when_limit_exceeded(monkeypatch):
    monkeypatch.setattr(_CHAT_LIMITER, "_per_minute_limit", 1)
    _CHAT_LIMITER.reset()
    mock = MockLLMProvider(responses=[LLMResult(reply="ok"), LLMResult(reply="ok")])
    app.dependency_overrides[get_llm_provider] = lambda: mock
    client = TestClient(app)

    payload = {
        "message": "hi",
        "turn_id": "t1",
        "cadence_snapshot": {"today": "2026-12-23"},
    }
    try:
        first = client.post("/chat", json=payload)
        assert first.status_code == 200
        second = client.post("/chat", json={**payload, "turn_id": "t2"})
        assert second.status_code == 429
        assert "Retry-After" in second.headers
    finally:
        app.dependency_overrides.clear()
        _CHAT_LIMITER.reset()


def test_inspect_endpoint_returns_429_when_limit_exceeded(monkeypatch):
    monkeypatch.setattr(_INSPECT_LIMITER, "_per_minute_limit", 1)
    _INSPECT_LIMITER.reset()
    client = TestClient(app)

    payload = {"mode": "privacy", "text": "hello world"}
    try:
        first = client.post("/debug/inspect", json=payload)
        assert first.status_code == 200
        second = client.post("/debug/inspect", json=payload)
        assert second.status_code == 429
        assert "Retry-After" in second.headers
    finally:
        _INSPECT_LIMITER.reset()


def test_rate_limiter_prunes_stale_buckets():
    limiter = RateLimiter(per_minute_limit=5, daily_global_cap=1000)
    for i in range(260):
        limiter.check_and_record(f"ip_{i}", now=10.0)
    limiter.check_and_record("ip_fresh", now=100.0)
    assert len(limiter._hits) == 1
    assert "ip_fresh" in limiter._hits
