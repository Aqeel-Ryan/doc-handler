FROM python:3.11.11-slim-bookworm
RUN apt-get update \
 && apt-get install -y --no-install-recommends tesseract-ocr tesseract-ocr-eng tesseract-ocr-ara tesseract-ocr-osd \
 && rm -rf /var/lib/apt/lists/*
RUN pip install --no-cache-dir pillow==11.0.0
ENV OMP_THREAD_LIMIT=1
COPY server.py /app/server.py
EXPOSE 8000
CMD ["python", "/app/server.py"]
