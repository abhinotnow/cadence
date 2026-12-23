from fastapi.testclient import TestClient

from app.main import app, get_llm_provider
from app.providers.base import LLMResult
from app.providers.mock_provider import MockLLMProvider
from app.schemas.actions import CreateTaskAction


client = TestClient(app)


def test_health_endpoint():
    res = client.get("/health")
    assert res.status_code == 200
    assert res.json() == {"status": "ok"}


def test_chat_returns_503_without_api_key(monkeypatch):
    monkeypatch.delenv("GROQ_API_KEY", raising=False)
    monkeypatch.delenv("TEMPO_LLM_API_KEY", raising=False)
    app.dependency_overrides.clear()

    res = client.post(
        "/chat",
        json={
            "message": "Hi",
            "turn_id": "t1",
            "cadence_snapshot": {"today": "2026-12-16"},
        },
    )
    assert res.status_code == 503


def test_chat_endpoint_with_dependency_override():
    mock = MockLLMProvider(
        responses=[
            LLMResult(
                reply="Scheduled a 9am stretch.",
                abstained=False,
                next_stage="plan_proposal",
                proposed_actions=[
                    CreateTaskAction(
                        action_type="create_task",
                        area_id="a1",
                        date="2026-12-16",
                        title="Morning stretch",
                        time="09:00",
                    )
                ],
            )
        ]
    )
    app.dependency_overrides[get_llm_provider] = lambda: mock
    try:
        res = client.post(
            "/chat",
            json={
                "message": "Schedule a stretch at 9am",
                "turn_id": "t1",
                "cadence_snapshot": {
                    "today": "2026-12-16",
                    "areas": [{"id": "a1", "name": "Fitness", "color": "sage"}],
                },
            },
        )
    finally:
        app.dependency_overrides.clear()

    assert res.status_code == 200
    body = res.json()
    assert body["reply"] == "Scheduled a 9am stretch."
    assert body["workflow_stage"] == "awaiting_approval"
    assert body["proposed_actions"][0]["status"] == "pending"
