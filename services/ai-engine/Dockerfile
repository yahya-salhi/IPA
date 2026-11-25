# IPA — AI Engine image (tickets 04 & 06: local document parsing + bounded AI workflows).
FROM python:3.12-slim

WORKDIR /app

COPY services/ai-engine/pyproject.toml ./pyproject.toml
COPY services/ai-engine/src ./src

RUN pip install --no-cache-dir . \
    && useradd --create-home --shell /bin/sh appuser \
    && chown -R appuser:appuser /app

USER appuser
EXPOSE 8000

CMD ["uvicorn", "ai_engine.api:create_app", "--factory", "--host", "0.0.0.0", "--port", "8000"]
