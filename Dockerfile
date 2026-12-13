FROM python:3.12-slim-bookworm
WORKDIR /project
RUN apt-get update && apt-get install -y --no-install-recommends poppler-utils && rm -rf /var/lib/apt/lists/*
COPY requirements.txt requirements-backend.txt ./
RUN pip install --no-cache-dir -r requirements-backend.txt
COPY scripts/ ./scripts/
COPY config/ ./config/
COPY open_data/ ./open_data/
RUN useradd -u 10001 -m researcher && mkdir -p data/derived docs open_data && chown -R researcher:researcher data docs open_data
USER researcher
ENV MPLCONFIGDIR=/tmp/matplotlib PYTHONDONTWRITEBYTECODE=1
ENTRYPOINT ["python"]
CMD ["scripts/literature.py","--help"]
