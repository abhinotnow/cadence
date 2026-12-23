import re
import snowballstemmer

_STOPWORDS = frozenset(
    {
        "a", "an", "and", "are", "as", "at", "be", "but", "by", "can", "do",
        "for", "from", "have", "i", "if", "in", "is", "it", "me", "my", "no",
        "not", "of", "on", "or", "should", "so", "that", "the", "this", "to",
        "was", "we", "what", "when", "will", "with", "would", "you", "your",
    }
)

_STEMMER = snowballstemmer.stemmer("english")


def bm25_tokenizer(text: str) -> list[str]:
    """Lowercase, split on non-alphanumerics, drop stopwords, and Snowball-stem."""
    raw_tokens = re.split(r"[^a-z0-9]+", text.lower())
    filtered = [tok for tok in raw_tokens if tok and tok not in _STOPWORDS]
    return _STEMMER.stemWords(filtered)
