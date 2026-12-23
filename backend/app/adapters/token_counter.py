from typing import Callable

def make_token_counter(encoding_name: str = "cl100k_base") -> Callable[[str], int]:
    """Return a tiktoken-backed token counter, falling back to len//4 if tiktoken isn't installed."""
    try:
        import tiktoken  # type: ignore[import-not-found]

        encoding = tiktoken.get_encoding(encoding_name)

        def _count(text: str) -> int:
            return len(encoding.encode(text)) if text else 0

        return _count
    except ImportError:

        def _fallback_count(text: str) -> int:
            if not text.strip():
                return 0
            return max(1, len(text) // 4)

        return _fallback_count
