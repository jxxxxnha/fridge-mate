# #79 PaddleOCR 메모리 측정용 이미지. ai-server 본 이미지와 따로 둔다.
# 본 이미지에 PaddleOCR을 넣을 때는 이 파일을 참고만 하고 ai-server/Dockerfile을 고친다.
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK=True

# OpenCV(libGL, glib)와 Paddle(OpenMP)이 쓰는 시스템 라이브러리
RUN apt-get update \
    && apt-get install -y --no-install-recommends libgl1 libglib2.0-0 libgomp1 \
    && rm -rf /var/lib/apt/lists/*

# CPU용 paddlepaddle. PyPI의 paddlepaddle이 CPU 빌드다
# 3.3.1은 oneDNN을 켜면 오류가 나서, 비교하려면 --build-arg PADDLE_VERSION=3.2.2로 만든다
ARG PADDLE_VERSION=3.3.1
RUN pip install paddlepaddle==${PADDLE_VERSION} paddleocr==3.8.0

WORKDIR /exp

# 모델을 이미지 안에 받아 둔다 (켤 때마다 받지 않게)
COPY ocr_common.py download_models.py ./
RUN python download_models.py

COPY server.py resize.py ./

EXPOSE 8080
CMD ["python", "server.py"]
