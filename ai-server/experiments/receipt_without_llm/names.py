"""상품 글자에서 식재료 사전 이름을 찾는다 (#252). LLM을 부르지 않는다.

순서
1. 비식품 낱말이 있으면 음식이 아닌 것으로 본다
2. 브랜드, 원산지, 용량, 괄호를 뺀 글자(core)가 사전 이름이나 별명과 똑같은지 본다
3. 글자 안에서 사전 이름을 찾는다. 뒤에 오는 낱말을 먼저 고른다 ("우유식빵" → 식빵)
   과자나 음료 같은 완제품 낱말이 있으면 잇지 않는다
4. 그래도 없으면 OCR 오타로 보고 비슷한 이름을 찾는다 (fuzzy). 추측이라 확인 필요로 둔다
"""

import csv
import re
import unicodedata
from collections.abc import Mapping
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

import words

FUZZY_MODES = ("none", "jamo", "rapidfuzz", "both")

# ---------------------------------------------------------------- 용량, 낱개 수, 단위

_ML = r"(?:ml|m1|mi|m\||m!|㎖|m(?![a-z가-힣]))"
_VOLUME = re.compile(
    rf"(?P<num>\d+(?:[.,]\d+)?|[il|](?=\s?l\b))\s?(?P<unit>kg|㎏|{_ML}|g|그램|리터|l(?![a-z]))", re.I
)
# 뒤에 오는 묶음 수. "70g*5", "700ml|3"
_TIMES = re.compile(r"^\s*(?:[*x×✕|!]\s*)+(\d{1,2})(?!\d)", re.I)
_PIECES = re.compile(r"(?:(\d{1,2})\s?\+\s?)?(\d{1,3})\s?(?:개입|매입|개들이|입|구|매|알|p(?![a-z])|t(?![a-z]))", re.I)
_COUNT = re.compile(r"(?<![\d.])(\d{1,2})\s?(개|단|대|쪽|모|팩|픽|봉지|봉|장|마리)(?!입|들|월|용)")
_UNIT_END = re.compile(r"[(/\s](개|단|모|팩|봉지|봉|마리)\)?\s*$")
_UNIT_FIX = {"픽": "팩", "봉지": "봉"}


@dataclass(frozen=True)
class Pack:
    amount: float | None = None
    amount_unit: str | None = None
    pieces: int | None = None
    unit: str | None = None


def _number(text: str) -> float:
    if not text[0].isdigit():
        return 1.0  # "IL"은 1L를 잘못 읽은 것이다
    return float(text.replace(",", "."))


def read_pack(raw: str) -> Pack:
    """상품 글자에서 포장 용량, 낱개 수, 단위를 읽는다. 산 개수가 아니다."""
    text = unicodedata.normalize("NFKC", raw).lower()
    text = re.sub(r"100\s?g\s?당", " ", text)
    # g를 9로 읽은 것 ("2.5k9")
    text = re.sub(r"(?<=\d)\s?k9", "kg", text)
    amount = amount_unit = pieces = None
    for match in _VOLUME.finditer(text):
        value, unit = _number(match["num"]), match["unit"].lower()
        if unit in ("kg", "㎏"):
            value, amount_unit = value * 1000, "g"
        elif unit in ("g", "그램"):
            amount_unit = "g"
        elif unit in ("l", "리터"):
            value, amount_unit = value * 1000, "ml"
        else:
            if value < 10:
                amount_unit = None
                continue
            amount_unit = "ml"
        if not 1 <= value <= 30000:
            amount_unit = None
            continue
        amount = round(value, 3)
        amount = int(amount) if amount == int(amount) else amount
        times = _TIMES.match(text[match.end() :])
        if times and int(times[1]) > 1:
            pieces = int(times[1])
        break
    if amount is None:
        # 끝의 g를 9로 읽은 것 ("비스킷 439" → 43g). 숫자 앞이 한글일 때만 본다
        match = re.search(r"(?<=[가-힣(])\s*(\d{2,3})9\)?\s*$", text)
        if match:
            amount, amount_unit = int(match[1]), "g"
    if pieces is None:
        match = _PIECES.search(text)
        if match:
            pieces = int(match[2]) + int(match[1] or 0)
    unit = None
    match = _COUNT.search(text)
    if match:
        unit = _UNIT_FIX.get(match[2], match[2])
        if unit == "개" and int(match[1]) > 1 and pieces is None:
            pieces = int(match[1])
    else:
        match = _UNIT_END.search(text)
        if match:
            unit = _UNIT_FIX.get(match[1], match[1])
    return Pack(amount, amount_unit if amount is not None else None, pieces if pieces and pieces > 1 else None, unit)


# ---------------------------------------------------------------- 글자 정리

_JUNK_VOLUME = re.compile(
    rf"\d+(?:[.,]\d+)*\s?(?:kg|{_ML}|g|l|cm|mm|개입|매입|개들이|입|구|매|알|개|단|대|쪽|모|팩|픽|봉지|봉|장|마리|망|송이|통|수|병|캔|포|종|인분|호|인치|인지|분|p|t|ct)?",
    re.I,
)


def tokens_of(raw: str) -> list[str]:
    """이름을 맞출 때 쓰는 한글 낱말들. 브랜드 표시, 괄호 안, 용량, 숫자를 뺀다. 원문은 바꾸지 않는다."""
    text = unicodedata.normalize("NFKC", raw)
    # "행복)깐마늘", "행복]깐마늘", "수입)양파". 여는 괄호가 앞에 있으면 "상추(적,청)" 같은 설명이다
    text = re.sub(r"^\W*[^()\[\]\s]{1,7}[)\]]\s*(?=.*[가-힣]{1})", "", text)
    text = re.sub(r"[(\[][^)\]]*(?:[)\]]|$)", " ", text)
    text = _JUNK_VOLUME.sub(" ", text)
    return re.findall(r"[가-힣]+", text)


_FRONT = tuple(sorted((*words.BRANDS, *words.MODIFIERS), key=len, reverse=True))
_BACK = tuple(sorted(words.TAILS, key=len, reverse=True))


def _strip_front(core: str, known: frozenset[str]) -> list[str]:
    """앞의 꾸미는 말을 하나씩 뺀 글자들. 사전 이름이 깎이지 않게 원래 글자부터 차례로 둔다."""
    forms, current = [core], core
    changed = True
    while changed:
        changed = False
        for word in _FRONT:
            if current.startswith(word) and len(current) > len(word) and current not in known:
                current, changed = current[len(word) :], True
                forms.append(current)
                break
    return forms


def _strip_back(core: str) -> str:
    changed = True
    while changed:
        changed = False
        for word in _BACK:
            if core.endswith(word) and len(core) > len(word):
                core, changed = core[: -len(word)], True
                break
    return core


# ---------------------------------------------------------------- 비슷한 정도

# OCR이 자주 헷갈리는 자모. 같은 묶음끼리 바뀐 것은 절반만 틀린 것으로 센다
_LOOKALIKE = [
    "ㅏㅑㅣㅓㅕ", "ㅗㅛㅡㅜㅠ", "ㅐㅔㅒㅖ", "ㅘㅚㅙㅢㅟㅝ",
    "ㄱㅋㄲ", "ㄷㅌㄹㄸ", "ㅂㅍㅃ", "ㅈㅊㅅㅉㅆ", "ㅇㅁㅎ", "ㄴㄹㄷ",
]
_CHO = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ"
_JUNG = "ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ"
_JONG = ("", *"ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ")


@lru_cache(maxsize=20000)
def jamo(text: str) -> str:
    """한글을 첫소리, 가운뎃소리, 끝소리로 푼다. "양파" → "ㅇㅑㅇㅍㅏ"."""
    out = []
    for char in text:
        code = ord(char) - 0xAC00
        if 0 <= code < 11172:
            out += [_CHO[code // 588], _JUNG[code % 588 // 28], _JONG[code % 28]]
        else:
            out.append(char)
    return "".join(out)


@lru_cache(maxsize=4000)
def _swap_cost(a: str, b: str) -> float:
    if a == b:
        return 0.0
    return 0.5 if any(a in group and b in group for group in _LOOKALIKE) else 1.0


@lru_cache(maxsize=50000)
def jamo_similarity(a: str, b: str) -> float:
    """자모 단위로 견준 비슷한 정도 (0~1). 모양이 닮은 자모가 바뀐 것은 덜 틀린 것으로 본다."""
    left, right = jamo(a), jamo(b)
    if not left or not right:
        return 0.0
    row = [float(i) for i in range(len(right) + 1)]
    for i, x in enumerate(left, 1):
        previous, row[0] = row[0], float(i)
        for j, y in enumerate(right, 1):
            previous, row[j] = row[j], min(row[j] + 1, row[j - 1] + 1, previous + _swap_cost(x, y))
    return 1 - row[-1] / max(len(left), len(right))


def rapidfuzz_similarity(a: str, b: str) -> float:
    """RapidFuzz의 기본 비율 (0~1). 글자(음절)를 통째로 견준다."""
    from rapidfuzz import fuzz  # 기본값(jamo)으로 돌릴 때는 이 라이브러리가 없어도 된다

    return fuzz.ratio(a, b) / 100


# 사전 이름의 글자 수마다 통과하는 점수(4는 네 글자 이상). train과 val 앞 절반에서 F1이 가장 높은 값으로 골랐다.
# 짧은 이름은 한 자만 달라도 다른 말이 되기 쉬워 높게 둔다. 1.01은 그 길이에서는 쓰지 않는다는 뜻이다
_JAMO_LIMIT = {2: 0.88, 3: 0.86, 4: 0.84}
_RAPIDFUZZ_LIMIT = {2: 1.01, 3: 1.01, 4: 0.80}


# ---------------------------------------------------------------- 이름 찾기


@dataclass(frozen=True)
class Match:
    name: str | None
    is_food: bool = True
    # 추측이라 사람이 봐야 하는지
    guess: bool = False
    # exact, partial, fuzzy, finished(완제품), nonfood, none
    how: str = "none"


def load_aliases(path: Path) -> dict[str, str]:
    with path.open(encoding="utf-8-sig", newline="") as file:
        return {row["alias"].replace(" ", ""): row["ingredient_name"] for row in csv.DictReader(file)}


# 뒤쪽에 다른 재료 말이 있어도 이쪽을 고르고("요거트딸기"), 맛을 나타내는 완제품 말이 앞에 있어도 잇는 것("치킨튀김가루")
_STRONG = frozenset(
    "요거트 식빵 라면 밥 케첩 마요네즈 소시지 두부 순두부 연두부 식초 김치 레몬즙 달걀 튀김가루 부침가루 빵가루 카레가루 고추장 된장 간장 "
    "식용유 콩기름 참기름 들기름 올리브오일 굴소스 머스터드".split()
)
# 맛이 붙으면 재료가 아닌 것 ("딸기우유", "바나나맛우유")
_PLAIN_ONLY = ("우유", "두유", "물", "꿀", "치즈")
_FLAVORS = ("초코", "딸기", "바나나", "커피", "카페", "메론", "멜론", "망고", "블루베리", "복숭아", "녹차", "검은콩", "아몬드")


class Matcher:
    def __init__(self, dictionary: Mapping[str, str], aliases: Mapping[str, str], fuzzy: str = "jamo") -> None:
        """dictionary는 {사전 이름: 기본 단위}, aliases는 {별명: 사전 이름}."""
        if fuzzy not in FUZZY_MODES:
            raise ValueError(f"fuzzy는 {FUZZY_MODES} 가운데 하나다")
        self.fuzzy = fuzzy
        self.terms: dict[str, str] = {name.replace(" ", ""): name for name in dictionary}
        for alias, name in (*aliases.items(), *words.EXTRA_ALIASES.items()):
            if name in dictionary:
                self.terms.setdefault(alias, name)
        self.known = frozenset(self.terms)
        # 한 글자 재료(무, 배, 김)는 글자 안에서 찾지 않는다. "배추", "무농약"에 걸린다
        self._inside = [term for term in self.terms if len(term) >= 2 and term not in words.WHOLE_ONLY]
        self._blocks = tuple(dict.fromkeys((*words.SNACKS, *words.FINISHED_ANY, *words.NOT_IN_DICT)))
        # 완제품과 비식품 말도 같이 견준다. 그쪽이 더 비슷하면 재료로 잇지 않는다
        self._fuzzy_terms = [
            *(term for term in self.terms if len(term) >= 2),
            *(word for word in (*self._blocks, *words.NONFOOD) if len(word) >= 3),
            "봉투",
        ]
        self._nonfood = frozenset(words.NONFOOD) - self.known

    # ------------------------------------------------------------

    def match(self, raw: str) -> Match:
        found = self._match(raw)
        if found.name == "소고기" and re.search(r"돼지|돈육|한돈", raw):
            # 사태, 불고기처럼 소와 돼지에 같이 쓰는 말
            return Match("돼지고기", guess=found.guess, how=found.how)
        return found

    def _match(self, raw: str) -> Match:
        parts = tokens_of(raw)
        full = "".join(re.findall(r"[가-힣]+", unicodedata.normalize("NFKC", raw)))
        core = "".join(parts)
        if self._is_nonfood(full):
            return Match(None, False, False, "nonfood")
        if not core:
            return Match(None, True, True)
        if re.search(r"3\s?분", raw):
            # 데워 먹는 카레, 짜장. 숫자를 빼면 재료 이름만 남는다
            return Match(None, how="finished")

        # 1. 똑같은 이름. 꾸미는 말을 앞뒤로 빼 가며 본다. 낱말 하나만으로는 보지 않는다
        for form in _strip_front(core, self.known):
            for text in dict.fromkeys((form, _strip_back(form))):
                if text in self.terms:
                    return Match(self.terms[text], how="exact")

        found = self._inside_match(core)
        if found:
            return self._longer(core, found) if found.name else found
        # 2. 마지막 낱말이 한 글자 재료인 것 ("나주 배", "햇살 김")
        last = _strip_back(parts[-1])
        if len(last) == 1 and last in self.terms and len(parts) > 1:
            return Match(self.terms[last], guess=True, how="partial")
        return self._fuzzy_match(core, parts)

    # ------------------------------------------------------------

    def _is_nonfood(self, text: str) -> bool:
        for word in words.NONFOOD_EXCEPT:
            text = text.replace(word, " ")
        return any(word in text for word in words.NONFOOD)

    def _inside_match(self, core: str) -> Match | None:
        text = core
        for brand in words.BRANDS:
            text = text.replace(brand, " ") if len(brand) >= 2 and brand not in self.known else text
        hits = [(text.rfind(term) + len(term), len(term), term) for term in self._inside if term in text]
        strong = [hit for hit in hits if self.terms[hit[2]] in _STRONG]
        strong = [hit for hit in strong if not any(word in text.replace(hit[2], " ") for word in words.SNACKS)]
        blocks = [(text.rfind(word) + len(word), len(word), word) for word in self._blocks if word in text]
        best = max(strong or hits, default=None)
        if best and strong and self._block_after(text, best, blocks):
            strong, best = [], max(hits)
        if best is None:
            return Match(None, how="finished") if blocks else None
        end, size, term = best
        name = self.terms[term]
        tail = _strip_back("가" + text[end:].replace(" ", ""))[1:]
        covering = [b for b in blocks if b[0] >= end and b[0] - b[1] <= end - size]
        if covering and not strong:
            return Match(None, how="finished")
        ends = any(text.rstrip().endswith(word) and len(text.rstrip()) > end for word in words.FINISHED_END)
        if strong:
            return Match(None, how="finished") if ends else Match(name, guess=len(tail) >= 2, how="partial")
        if blocks or any(word in re.sub(r"맛있|맛나|맛김|맛소금|맛술|맛살|(?:옛날|고향|참|손|엄마)맛", "", text) for word in words.FLAVOR):
            return Match(None, how="finished")
        if name in _PLAIN_ONLY and any(word in text[: end - size] for word in _FLAVORS):
            return Match(None, how="finished")
        if ends:
            return Match(None, how="finished")
        if len(tail) >= 2:
            # 재료 말 뒤에 모르는 말이 더 있으면 다른 상품일 때가 많다 ("감자사워크림")
            return Match(None, guess=True, how="finished")
        return Match(name, guess=bool(tail), how="partial")

    @staticmethod
    def _block_after(text: str, best: tuple[int, int, str], blocks: list[tuple[int, int, str]]) -> bool:
        return any(block[0] > best[0] for block in blocks)

    # ------------------------------------------------------------

    def _longer(self, core: str, found: Match) -> Match:
        """앞부분이 깨져 넓은 이름만 걸린 것을 구체적인 이름으로 바꾼다 ("방물토마토" → 토마토가 아니라 방울토마토)."""
        if self.fuzzy == "none":
            return found
        best = (0.0, "")
        for text in dict.fromkeys((core, _strip_back(core))):
            if text in self.known:
                return found
            for term, name in self.terms.items():
                if name == found.name or len(term) <= len(found.name) or not term.endswith(found.name) or len(text) < len(term):
                    continue
                if text[-len(term) :] not in self.known:
                    best = max(best, (self._score(term, text[-len(term) :]), term))
        return Match(self.terms[best[1]], guess=True, how="fuzzy") if best[0] else found

    def _fuzzy_match(self, core: str, parts: list[str]) -> Match:
        if self.fuzzy == "none":
            return Match(None, guess=True)
        candidates: set[str] = set()
        for text in (core, *parts):
            for form in _strip_front(text, self.known):
                candidates.update((form, _strip_back(form)))
        best: tuple[float, int, str] | None = None
        for term in self._fuzzy_terms:
            size = len(term)
            for text in candidates:
                windows = {text} if abs(len(text) - size) <= 1 else set()
                if size >= 3 and len(text) > size and term not in words.WHOLE_ONLY:
                    # 앞에 모르는 브랜드가 붙은 것. 재료 말은 뒤에 온다
                    windows.add(text[-size:])
                for window in windows:
                    score = self._score(term, window)
                    if score and (best is None or (score, size) > best[:2]):
                        best = (score, size, term)
        if best is None:
            return Match(None, guess=True)
        if best[2] in self._nonfood:
            return Match(None, False, True, "nonfood")
        name = self.terms.get(best[2])
        return Match(name, guess=True, how="fuzzy" if name else "finished")

    def _score(self, term: str, text: str) -> float:
        """통과한 점수. 못 미치면 0. both는 둘 중 하나라도 통과하면 된다."""
        key = min(len(term), 4)
        if abs(len(term) - len(text)) > 1:
            return 0
        scores = []
        if self.fuzzy in ("jamo", "both"):
            score = jamo_similarity(term, text)
            scores.append(score if score >= _JAMO_LIMIT[key] else 0)
        if self.fuzzy in ("rapidfuzz", "both"):
            score = rapidfuzz_similarity(term, text)
            scores.append(score if score >= _RAPIDFUZZ_LIMIT[key] else 0)
        return max(scores)
