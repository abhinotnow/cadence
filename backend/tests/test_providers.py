import httpx
import pytest

from app.providers.base import LLMOutputError, LLMProviderError, LLMResult, TokenUsage, parse_llm_json
from app.providers.mock_provider import MockLLMProvider
from app.providers.openai_compat import OpenAICompatibleProvider


def test_parse_llm_json_strips_fences_and_attaches_usage():
    raw = """```json
    {
      "reply": "Let's keep your plan light today.",
      "abstained": false,
      "next_stage": "plan_proposal",
      "memory_candidates": [],
      "proposed_actions": []
    }
    ```"""
    usage = TokenUsage(prompt_tokens=100, completion_tokens=25, total_tokens=125)
    result = parse_llm_json(raw, usage=usage)
    assert result.reply == "Let's keep your plan light today."
    assert result.next_stage == "plan_proposal"
    assert result.usage.total_tokens == 125


def test_parse_llm_json_raises_on_invalid_json():
    with pytest.raises(LLMOutputError):
        parse_llm_json("not json at all")


def test_mock_provider_queue_and_calls_and_handler():
    r1 = LLMResult(reply="First")
    r2 = '{"reply": "Second", "abstained": true}'
    mock = MockLLMProvider(responses=[r1, r2])

    assert mock.generate("sys1", "usr1").reply == "First"
    out2 = mock.generate("sys2", "usr2")
    assert out2.reply == "Second"
    assert out2.abstained is True
    assert mock.calls == [("sys1", "usr1"), ("sys2", "usr2")]

    with pytest.raises(RuntimeError):
        mock.generate("sys3", "usr3")

    dynamic = MockLLMProvider(
        handler=lambda sys, usr: LLMResult(reply="Abstaining", abstained=("ABSTAIN" in sys))
    )
    assert dynamic.generate("PLEASE ABSTAIN", "hi").abstained is True


def test_openai_compatible_provider_posts_to_chat_completions(monkeypatch):
    captured = {}

    class FakeResponse:
        def raise_for_status(self):
            return None

        def json(self):
            return {
                "choices": [
                    {
                        "message": {
                            "content": "Plan ready!",
                            "tool_calls": [
                                {
                                    "id": "call_1",
                                    "type": "function",
                                    "function": {
                                        "name": "create_task",
                                        "arguments": '{"area_id":"area_health","date":"2026-12-28","title":"5k run","time":"18:00","rationale":"Fits evening window"}',
                                    },
                                },
                                {
                                    "id": "call_2",
                                    "type": "function",
                                    "function": {
                                        "name": "save_memory",
                                        "arguments": '{"category":"preference","subject_key":"workout_time","content":"Evening 18:00","confidence":0.9}',
                                    },
                                },
                                {
                                    "id": "call_bad",
                                    "type": "function",
                                    "function": {
                                        "name": "create_task",
                                        "arguments": "{not valid json",
                                    },
                                },
                            ],
                        }
                    }
                ],
                "usage": {"prompt_tokens": 50, "completion_tokens": 10, "total_tokens": 60},
            }

    def fake_post(url, headers=None, json=None, timeout=None):
        captured["url"] = url
        captured["headers"] = headers
        captured["json"] = json
        return FakeResponse()

    monkeypatch.setattr(httpx, "post", fake_post)

    provider = OpenAICompatibleProvider(api_key="test-key")
    result = provider.generate("sys", "usr")

    assert captured["url"] == "https://api.groq.com/openai/v1/chat/completions"
    assert captured["headers"]["Authorization"] == "Bearer test-key"
    assert captured["json"]["tool_choice"] == "auto"
    assert len(captured["json"]["tools"]) == 2
    assert {t["function"]["name"] for t in captured["json"]["tools"]} == {"propose_actions", "save_memory"}
    assert result.reply == "Plan ready!"
    assert len(result.proposed_actions) == 1
    assert result.rationales == ["Fits evening window"]
    assert len(result.memory_candidates) == 1
    assert result.next_stage == "awaiting_approval"
    assert result.usage.total_tokens == 60


def test_openai_compatible_provider_wraps_http_errors(monkeypatch):
    def fake_post(*args, **kwargs):
        raise httpx.ConnectError("network down")

    monkeypatch.setattr(httpx, "post", fake_post)
    provider = OpenAICompatibleProvider(api_key="test-key")

    with pytest.raises(LLMProviderError):
        provider.generate("sys", "usr")


def test_openai_compatible_provider_parses_batch_actions(monkeypatch):
    class FakeResponse:
        def raise_for_status(self):
            return None

        def json(self):
            return {
                "choices": [
                    {
                        "message": {
                            "content": "",
                            "tool_calls": [
                                {
                                    "id": "call_batch",
                                    "type": "function",
                                    "function": {
                                        "name": "propose_actions",
                                        "arguments": (
                                            '{"reply":"Drafted two areas for review.","actions":['
                                            '{"action_type":"create_area","name":"Sleep","color":"blue","rationale":"Track sleep."},'
                                            '{"action_type":"create_area","name":"Hydration","color":"teal","rationale":"Track water."},'
                                            '{"action_type":"create_area","name":"","color":"not-a-color","rationale":"Bad item."}'
                                            ']}'
                                        ),
                                    },
                                }
                            ],
                        }
                    }
                ],
                "usage": {"prompt_tokens": 40, "completion_tokens": 20, "total_tokens": 60},
            }

    monkeypatch.setattr(httpx, "post", lambda *args, **kwargs: FakeResponse())
    result = OpenAICompatibleProvider(api_key="test-key").generate("sys", "usr")

    assert result.reply == "Drafted two areas for review."
    assert len(result.proposed_actions) == 2
    assert [a.name for a in result.proposed_actions] == ["Sleep", "Hydration"]
    assert result.rationales == ["Track sleep.", "Track water."]
    assert result.next_stage == "awaiting_approval"
