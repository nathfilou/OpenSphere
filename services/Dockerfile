FROM python:3.11-slim AS base
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential libxml2-dev libxslt1-dev && \
    rm -rf /var/lib/apt/lists/*

COPY pyproject.toml ./
COPY opensphere_services ./opensphere_services
COPY migrations ./migrations
RUN pip install --no-cache-dir .

RUN useradd -r -u 10001 opensphere
USER opensphere

CMD ["opensphere-extraction-worker"]