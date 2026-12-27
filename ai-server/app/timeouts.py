"""인식 시간 제한 (AI-12, #130).

안쪽이 먼저 끝나야 바깥쪽이 이유를 받아 "인식 실패" 화면을 보여 준다. 짧은 것부터 이 순서를 지킨다.

    LLM·VLM(LLM_TIMEOUT_SECONDS) + 영수증 규칙(RULES_SECONDS) < AI 서버 전체(RECOGNITION_TIMEOUT_SECONDS)
    < Next.js가 AI 서버를 기다리는 시간(web/src/lib/ai-server.ts의 AI_TIMEOUT_MS)
    < 분석 API의 maxDuration(web/src/app/api/recognitions/analyze/route.ts) ≤ Vercel 함수 제한

순서는 web/tests/recognition-timeouts.test.mjs가 확인한다. 값을 바꾸면 설계 문서 6-4도 같이 고친다.
"""

import time

# 요청 하나를 받고 답할 때까지 (초). 앞 영수증을 기다린 시간도 들어간다.
# 가장 오래 걸린 영수증(사진 받기 0.6초 + 글자 읽기 35.8초)에 LLM을 부를 시간을 더해 정했다.
# 글자 읽기를 빠르게 바꾸기(#128) 전에 내 컴퓨터에서 잰 값이다. Railway에서 다시 쟀고, LLM이 늦을 때 기다릴 시간이 필요해 그대로 둔다
RECOGNITION_TIMEOUT_SECONDS = 45.0

# LLM·VLM을 기다리는 시간 (초). 다시 부르는 시간까지 더한 값이다. 보통 3~8초인데 가끔 Gemini가 늦어 12~21초가 걸린다.
# 20초로 두었을 때 Railway에서 긴 영수증이 전체 시간이 남았는데도 여기서 끊겨 실패했다 (#128).
# 긴 영수증은 사진을 받고 글자를 읽는 데 11~13초를 써서, 45초 중 30초까지 기다릴 수 있다
LLM_TIMEOUT_SECONDS = 30.0
# 남은 시간이 이보다 짧으면 LLM·VLM을 부르지 않는다. 답을 받기 전에 끊겨 요금만 나가기 쉽다.
# 영수증 LLM이 보통 4~8초 걸린다
MIN_LLM_SECONDS = 8.0

# 차례가 왔을 때 글자를 읽을 시간이 이보다 짧으면 읽지 않는다 (초). #128 전에 보통 영수증 한 장이 7~13초 걸렸고,
# 앞 영수증이 끊겨 프로세스를 다시 띄웠으면 모델을 불러오느라 2~3초가 더 걸린다.
# 모자란 채로 읽으면 중간에 끊겨 그동안 읽은 것을 버린다. 그만큼 뒤 영수증도 늦어져서 계속 실패한다
MIN_OCR_SECONDS = 18.0

# 영수증 LLM이 실패했을 때 규칙(app/receipt_rules/)으로 예비 결과를 만들 시간 (초). 이만큼 LLM을 먼저 끊는다.
# 영수증 653장에서 가장 오래 걸린 것이 0.1초였다 (내 컴퓨터). 사진을 받고 글자를 읽는 데 14초까지는 LLM이 30초를 그대로 쓴다.
# 늘리면 11~13초 걸리는 긴 영수증에서 LLM을 기다리는 시간이 줄어든다
RULES_SECONDS = 1.0

# LLM·VLM이 바로 실패했을 때 다시 부르는 횟수. 어떤 오류에 다시 부르는지는 app/llm.py에 있다
MAX_LLM_RETRIES = 1
LLM_RETRY_WAIT_SECONDS = 1.0

# 가짜 응답의 timeout 시나리오가 답하는 시간 (초). Next.js가 먼저 끊도록 AI_TIMEOUT_MS보다 길게 둔다
MOCK_TIMEOUT_SECONDS = 55.0


class RecognitionTimeout(Exception):
    """정한 시간 안에 인식을 끝내지 못했다. 문구에는 사진이나 읽은 글자를 넣지 않는다."""


class Deadline:
    """요청 하나의 마감 시각. 단계마다 남은 시간을 여기서 구한다."""

    def __init__(self, seconds: float | None = None) -> None:
        self._end = time.monotonic() + (RECOGNITION_TIMEOUT_SECONDS if seconds is None else seconds)

    def left(self) -> float:
        return max(0.0, self._end - time.monotonic())

    def left_before_llm(self) -> float:
        """LLM을 부를 시간을 남겨 두고 쓸 수 있는 시간."""
        return max(0.0, self.left() - MIN_LLM_SECONDS)

    def ocr_queue_timeout(self) -> float:
        """앞 영수증을 기다려도 되는 시간. 글자를 읽을 시간은 남겨 둔다."""
        return max(0.0, self.left_before_llm() - MIN_OCR_SECONDS)

    def llm_timeout(self, *, keep: float = 0.0) -> float:
        """LLM·VLM을 기다릴 시간. keep은 LLM이 실패한 뒤에 쓰려고 남겨 두는 시간이다."""
        return min(LLM_TIMEOUT_SECONDS, max(0.0, self.left() - keep))
