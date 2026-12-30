# Build context: the repository root (docker-compose.yml sets it), so the image also carries data/seed.
FROM python:3.13-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
RUN useradd --create-home --uid 1000 app
WORKDIR /srv/backend
COPY backend/pyproject.toml ./
COPY backend/app ./app
RUN pip install --no-cache-dir .
COPY backend/alembic.ini ./
COPY backend/migrations ./migrations
# Exercise library (the app reads /srv/data/seed)
COPY data/seed /srv/data/seed
# Garmin keys, original recordings and raw JSON, and the app's own backups (named volume; Docker copies this ownership to it)
RUN mkdir -p /srv/garmin && chown app:app /srv/garmin && chmod 700 /srv/garmin
USER app
EXPOSE 8000
CMD ["sh", "-c", "python -m app.cli wait-db && python -m app.cli backup --before-update && alembic upgrade head && python -m app.cli bootstrap && exec uvicorn app.main:app --host 0.0.0.0 --port 8000"]
