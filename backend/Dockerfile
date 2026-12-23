FROM python:3.13-slim
COPY --from=ghcr.io/astral-sh/uv:latest /uv /uvx /bin/

RUN useradd -m -u 1000 appuser
WORKDIR /app
ENV FASTEMBED_CACHE_PATH=/home/appuser/.cache/fastembed \
    HF_HOME=/home/appuser/.cache/huggingface \
    TIKTOKEN_CACHE_DIR=/home/appuser/.cache/tiktoken \
    PYTHONUNBUFFERED=1

COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project

RUN uv pip install \
    https://github.com/explosion/spacy-models/releases/download/en_core_web_lg-3.8.0/en_core_web_lg-3.8.0-py3-none-any.whl
RUN mkdir -p "$FASTEMBED_CACHE_PATH" "$HF_HOME" "$TIKTOKEN_CACHE_DIR" \
    && /app/.venv/bin/python -c "from fastembed import TextEmbedding; TextEmbedding(model_name='BAAI/bge-small-en-v1.5')" \
    && /app/.venv/bin/python -c "import tiktoken; tiktoken.get_encoding('cl100k_base')" \
    && chown -R appuser:appuser /app /home/appuser/.cache

COPY --chown=appuser:appuser app ./app
USER appuser
EXPOSE 7860
CMD ["/app/.venv/bin/uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "7860"]