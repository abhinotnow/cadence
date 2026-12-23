import httpx
from app.providers.base import LLMOutputError, LLMProviderError, LLMResult, TokenUsage, parse_llm_json
from app.providers.tools import TEMPO_TOOLS
import json
import logging
from pydantic import ValidationError
from app.providers.tools import ACTION_TOOL_MODELS, TEMPO_TOOLS
from app.schemas.memory import MemoryCandidate

logger = logging.getLogger(__name__)

class OpenAICompatibleProvider:
    def __init__(
        self,
        api_key: str,
        model: str = "openai/gpt-oss-120b",
        base_url: str = "https://api.groq.com/openai/v1",
        timeout: float = 30.0,
    ) -> None:
        self._api_key = api_key
        self._model = model
        self._base_url = base_url.rstrip("/")
        self._timeout = timeout

    def generate(self, system_prompt: str, user_prompt: str, messages: list[dict[str, str]] | None = None) -> LLMResult:
        request_body = {
            "model": self._model,
            "temperature": 0.2,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt}
            ],
            "tools": TEMPO_TOOLS,
            "tool_choice": "auto"
        }
        if messages is not None:
            request_body["messages"] = messages
        headers = {
            "Authorization": f"Bearer {self._api_key}",
            "Content-Type": "application/json"
        }
        try:
            response = httpx.post(url=f"{self._base_url}/chat/completions", headers=headers, json=request_body, timeout= self._timeout)
            response.raise_for_status()
            data = response.json()
            usage_dict = data.get("usage", {})
            usage = TokenUsage(
                prompt_tokens = usage_dict.get("prompt_tokens", 0),
                completion_tokens = usage_dict.get("completion_tokens", 0),
                total_tokens = usage_dict.get("total_tokens", 0)
            )
            #content = data["choices"][0]["message"]["content"]
            #output = parse_llm_json(content,usage)
            #return output
            message = data["choices"][0]["message"]
            reply = (message.get("content") or "").strip()
            memory_candidates = []
            proposed_actions = []
            rationales = []
            def _parse_action(name: str, raw_args: dict) -> None:
                args = dict(raw_args)
                rationale = str(args.pop("rationale", "")).strip() or "No rationale"
                args["action_type"] = name
                action = ACTION_TOOL_MODELS[name].model_validate(args)
                proposed_actions.append(action)
                rationales.append(rationale)

            for call in message.get("tool_calls") or []:
                try:
                    name = call["function"]["name"]
                    args = json.loads(call["function"]["arguments"])
                    if name == "save_memory":
                        memory_candidates.append(MemoryCandidate.model_validate(args))
                    elif name == "propose_actions":
                        batch_reply = str(args.get("reply") or "").strip()
                        if not reply and batch_reply:
                            reply = batch_reply
                        for item in args.get("actions") or []:
                            try:
                                act_name = item["action_type"]
                                if act_name in ACTION_TOOL_MODELS:
                                    _parse_action(act_name, item)
                                else:
                                    logger.warning("Skipping unknown action_type in batch: %s", act_name)
                            except (KeyError, TypeError, ValidationError) as item_exc:
                                logger.warning("Skipping invalid action item in batch: %s", item_exc)
                    elif name in ACTION_TOOL_MODELS:
                        _parse_action(name, args)
                except (json.JSONDecodeError, KeyError, TypeError, ValidationError) as exc:
                    logger.warning("Skipping invalid tools call: %s", exc)

            if not reply and proposed_actions:
                reply = "I drafted these proposed updates for your review."

            return LLMResult(
                reply = reply,
                abstained = False,
                next_stage = "awaiting_approval" if proposed_actions else "context_gathering",
                memory_candidates=memory_candidates,
                proposed_actions=proposed_actions,
                rationales=rationales,
                usage=usage
            )

        except httpx.HTTPStatusError as exc:
            status = exc.response.status_code
            body = exc.response.text[:500]
            logger.warning("LLM provider HTTP %s: %s", status, body)
            if status == 429:
                raise LLMProviderError("Tempo is temporarily rate-limited by the LLM provider. Please retry in a few seconds.") from exc
            if status in (401, 403):
                raise LLMProviderError(f"LLM API authentication failed (HTTP {status}). Check TEMPO_LLM_API_KEY.") from exc
            if status == 400 and ("tool_use_failed" in body or "tool call validation failed" in body.lower()):
                raise LLMProviderError("Tempo couldn't format that tool call. Please try again.") from exc
            raise LLMProviderError(f"LLM provider error (HTTP {status}).") from exc
        except httpx.HTTPError as exc:
            raise LLMProviderError(f"Network error contacting LLM provider: {exc}") from exc
        except (KeyError, ValueError, IndexError) as exc:
            raise LLMOutputError(f"Malformed provider response: {exc}") from exc
