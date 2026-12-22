"""식재료 사전의 이름과 기본 단위 (AI-10, #128).

LLM이 고를 이름 목록과, 영수증에 단위가 없을 때 채울 단위로 쓴다. DB에 연결하지 않고 파일에서 읽는다.

원본은 supabase/seed-data/ingredients.csv다. Railway는 ai-server 폴더만 올려서 원본을 읽을 수 없으므로
app/ingredients.csv에 똑같은 파일을 둔다. 원본을 고치면 이 파일도 다시 복사한다.
둘이 다르면 tests/test_ingredients.py가 실패한다.
"""

import csv
from collections.abc import Mapping
from functools import lru_cache
from pathlib import Path
from types import MappingProxyType

DATA_PATH = Path(__file__).with_name("ingredients.csv")


@lru_cache
def default_units() -> Mapping[str, str]:
    """{사전 이름: 기본 단위}. 순서는 파일과 같다."""
    with DATA_PATH.open(encoding="utf-8", newline="") as file:
        units = {row["name"]: row["default_unit"] for row in csv.DictReader(file)}
    if not units:
        # 비어 있으면 모든 품목이 "미등록"이 되는데 오류는 나지 않는다. 서버가 뜰 때 알게 한다
        raise ValueError("식재료 사전 파일이 비어 있다")
    return MappingProxyType(units)
