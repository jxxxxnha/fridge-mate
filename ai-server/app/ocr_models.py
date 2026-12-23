"""PaddleOCR 모델 이름과 설정 (AI-7, #125).

Dockerfile이 이 파일만 먼저 넣어서 모델을 이미지 안에 받아 둔다 (python ocr_models.py).
그래서 app 안의 다른 파일을 불러오지 않는다. 이 파일을 고치면 이미지를 만들 때 모델을 다시 받고,
ocr.py만 고치면 다시 받지 않는다.

모델이나 설정을 바꾸면 AGENTS.md 라이브러리 표와 설계 문서 10장도 같이 고친다.
"""

from typing import Any

# 글자 찾기(det)는 가벼운 mobile 모델. server 모델은 메모리가 너무 커서 쓰지 않는다 (#79)
DET_MODEL = "PP-OCRv5_mobile_det"
# 글자 읽기(rec)는 한국어 모델
REC_MODEL = "korean_PP-OCRv5_mobile_rec"


def build(cpu_threads: int | None = None) -> Any:
    """PaddleOCR을 만든다. 모델 파일이 없으면 이때 받는다."""
    from paddleocr import PaddleOCR

    kwargs: dict[str, Any] = {
        "text_detection_model_name": DET_MODEL,
        "text_recognition_model_name": REC_MODEL,
        # 영수증은 똑바로 찍는다고 보고 문서 방향 돌리기·휘어짐 펴기·줄 방향 판단은 끈다.
        # 켜면 모델이 3개 더 올라가 메모리가 늘어난다 (#79)
        "use_doc_orientation_classify": False,
        "use_doc_unwarping": False,
        "use_textline_orientation": False,
        # CPU 가속(oneDNN). 끄면 3배쯤 느려서 Railway에서 긴 영수증이 시간 제한을 넘긴다 (#128).
        # paddlepaddle 3.3.1에서 켜면 "ConvertPirAttribute2RuntimeAttribute not support" 오류가 나서 3.2.2를 쓴다
        "enable_mkldnn": True,
    }
    if cpu_threads:
        kwargs["cpu_threads"] = cpu_threads
    return PaddleOCR(**kwargs)


if __name__ == "__main__":
    build()
    print(f"모델 받음: {DET_MODEL}, {REC_MODEL}", flush=True)
