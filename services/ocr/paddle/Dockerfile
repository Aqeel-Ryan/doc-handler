FROM python:3.11.11-slim-bookworm
RUN apt-get update \
 && apt-get install -y --no-install-recommends libgl1 libglib2.0-0 libgomp1 \
 && rm -rf /var/lib/apt/lists/*
# 3.3.x breaks oneDNN on CPU (ConvertPirAttribute2RuntimeAttribute); 3.2.2 works.
RUN pip install --no-cache-dir paddlepaddle==3.2.2 paddleocr==3.7.0
ENV PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK=True
# Bake the models into the image so the container never downloads at runtime.
RUN python -c "from paddleocr import PaddleOCR; [PaddleOCR(lang='en', text_detection_model_name=f'PP-OCRv5_{t}_det', text_recognition_model_name='PP-OCRv5_mobile_rec', use_doc_orientation_classify=True, use_doc_unwarping=False, use_textline_orientation=True) for t in ('server','mobile')]"
COPY server.py /app/server.py
EXPOSE 8000
CMD ["python", "/app/server.py"]
