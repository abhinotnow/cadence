from typing import Callable
from app.providers.base import LLMOutputError, LLMResult, parse_llm_json


class MockLLMProvider:
    def __init__(
        self,
        responses: list[LLMResult | str] | None = None,
        handler: Callable[[str, str], LLMResult] | None = None,
    ) -> None:
        self._responses = list(responses or [])
        self._handler = handler
        self.calls: list[tuple[str,str]] = []

    def generate(
        self,
        system_prompt: str,
        user_prompt: str,
        messages: list[dict[str, str]] | None = None,
    ) -> LLMResult:
        self.calls.append((system_prompt,user_prompt))
        if not self._responses and not self._handler:
            raise RuntimeError
        if self._handler is not None:
            result = self._handler(system_prompt, user_prompt)
            return result
        else:
            response = self._responses.pop(0)
            if isinstance(response, str):
                response = parse_llm_json(response)
                return response
            else:
                return response