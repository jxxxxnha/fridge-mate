"""이미지를 만들 때 모델을 미리 받아 둔다.

Railway처럼 컨테이너를 새로 켤 때마다 모델을 내려받으면 첫 요청이 느려지고
받는 곳이 막히면 서버가 못 뜬다. 그래서 이미지 안에 넣어 둔다.
"""

from ocr_common import DET_MODELS, build_ocr

for det in DET_MODELS:
    build_ocr(det)
    print(f"모델 받음: {det}", flush=True)
