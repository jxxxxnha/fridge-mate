# Python 버전은 PaddleOCR(paddlepaddle 3.2)이 지원하는 3.9~3.13 안에서 3.12로 고정한다.
# 바꾸면 docs/시작_가이드.md 3장과 AGENTS.md도 같이 고친다.
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    # PaddleOCR이 켜질 때 모델 받는 곳에 접속해 보는 확인을 건너뛴다. 모델은 이미지 안에 있다
    PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK=True \
    # 이보다 화소가 많은 사진은 풀기 전에 거절한다. app/ocr.py의 MAX_PIXELS와 같은 값이다
    OPENCV_IO_MAX_IMAGE_PIXELS=50000000

# OpenCV(libGL, glib)와 Paddle(OpenMP)이 쓰는 시스템 라이브러리
RUN apt-get update \
    && apt-get install -y --no-install-recommends libgl1 libglib2.0-0 libgomp1 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# root가 아닌 사용자로 실행한다
RUN useradd --create-home --uid 1000 app

# 라이브러리를 먼저 설치해 두면 코드만 바꿨을 때 이 단계를 다시 하지 않는다
COPY requirements.txt .
RUN pip install -r requirements.txt

USER app

# PaddleOCR 모델을 이미지 안에 받아 둔다 (/home/app/.paddlex). 켤 때마다 받으면 첫 요청이 느려지고,
# 받는 곳이 막히면 서버가 못 뜬다. 모델 이름이 든 ocr_models.py만 먼저 넣어서,
# 다른 코드를 고쳐도 모델을 다시 받지 않는다
COPY --chown=app app/ocr_models.py /tmp/ocr-models/ocr_models.py
RUN python /tmp/ocr-models/ocr_models.py && rm -rf /tmp/ocr-models

COPY app ./app

# Railway는 PORT를 정해서 넘겨준다. 내 컴퓨터에서는 8000을 쓴다
ENV PORT=8000
EXPOSE 8000

CMD ["sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT}"]
