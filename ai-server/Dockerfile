# Python 버전은 PaddleOCR(paddlepaddle 3.3)이 지원하는 3.9~3.13 안에서 3.12로 고정한다.
# 바꾸면 docs/시작_가이드.md 3장과 AGENTS.md도 같이 고친다.
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

WORKDIR /app

# root가 아닌 사용자로 실행한다
RUN useradd --create-home --uid 1000 app

# 라이브러리를 먼저 설치해 두면 코드만 바꿨을 때 이 단계를 다시 하지 않는다
COPY requirements.txt .
RUN pip install -r requirements.txt

COPY app ./app

USER app

# Railway는 PORT를 정해서 넘겨준다. 내 컴퓨터에서는 8000을 쓴다
ENV PORT=8000
EXPOSE 8000

CMD ["sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT}"]
