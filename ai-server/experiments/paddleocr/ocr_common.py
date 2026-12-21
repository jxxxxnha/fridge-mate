"""실험용 PaddleOCR 설정. 서버(server.py)와 모델 받기(download_models.py)가 같이 쓴다.

글자 찾기(det) 모델만 server / mobile 두 가지로 바꿔 가며 잰다.
글자 읽기(rec)는 한국어 모델 하나로 고정한다.
"""

import os

REC_MODEL = "korean_PP-OCRv5_mobile_rec"
DET_MODELS = {
    "server": "PP-OCRv5_server_det",
    "mobile": "PP-OCRv5_mobile_det",
}


def build_ocr(det: str, cpu_threads: int | None = None, enable_mkldnn: bool = False):
    from paddleocr import PaddleOCR

    kwargs = {
        "text_detection_model_name": DET_MODELS[det],
        "text_recognition_model_name": REC_MODEL,
        # 영수증은 똑바로 찍는다고 보고 문서 방향 돌리기·휘어짐 펴기·줄 방향 판단은 끈다.
        # 켜면 모델이 3개 더 올라가서 메모리가 늘어난다.
        "use_doc_orientation_classify": False,
        "use_doc_unwarping": False,
        "use_textline_orientation": False,
        # paddlepaddle 3.3.1 + oneDNN(mkldnn)은 PP-OCRv5에서
        # "ConvertPirAttribute2RuntimeAttribute not support" 오류가 나서 기본으로 끈다.
        "enable_mkldnn": enable_mkldnn,
    }
    if cpu_threads:
        kwargs["cpu_threads"] = cpu_threads
    return PaddleOCR(**kwargs)


def env_det() -> str:
    det = os.environ.get("OCR_DET", "server")
    if det not in DET_MODELS:
        raise SystemExit(f"OCR_DET는 {list(DET_MODELS)} 중 하나여야 한다: {det}")
    return det
