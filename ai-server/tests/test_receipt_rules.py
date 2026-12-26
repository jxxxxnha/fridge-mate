"""영수증 규칙(app/receipt_rules/) 시험 (#252, #282). 영수증 글자는 모두 지어낸 것이다.

실행: ai-server 폴더에서 python -m unittest discover -s tests
"""

import unittest

from app.ingredients import default_units
from app.receipt_rules import words
from app.receipt_rules.extract import extract, fallback_result, matcher
from app.receipt_rules.layout import (
    clean_name, find_date, find_total, is_header, is_stop, read_numbers, read_receipt, split_tail,
)
from app.receipt_rules.names import jamo, jamo_similarity, read_pack

TWO_LINE = """주)햇살마트
[주소]
판매일:26-03-05 18:20, 목요일 계산대:001
NO.  상품명  단가  수량  금액
001 햇살)깐마늘200g
8800000000011  3, 500  2  7,000#
002 바나나맛쿠키 80g
8800000000028  1.500  1  1.500
003  안심란 특란30구
8800000000035  6,990  6,990*#
(*)할인금액  -1,000
(#)면세물품  13,990
합  계:  15.490
신용카드지불:  15,490
"""

ONE_LINE = """홈플러스 햇살점
2026/03/05 20:21:16[목]  TM:000104
상품명  단가  수량  금액
01*두부 300G  1,980  2  3,960
에누리(행사)  2609998887776  -1,980
02 딸기쥬스 1.5L  2,500  1  2,500
03 고무장갑  2,000  1  2,000
합계  8,460
할인(에누리)  -1,980
결제대상금액  6,480
"""

BRACKET = """(주)아성다이소_햇살점
[POS 1000000]  2026.03.05 17:50:10
초코쿠키(80 g)  1,0002  2,000
[100000001]
행주 3매입  1,000  1  1,000
[1000002]
판매합계  3,000
"""


def items(text: str) -> list[dict]:
    return [item.model_dump() for item in extract(text).result.items]


class NumbersTest(unittest.TestCase):
    def check(self, cells: list[str], price, qty, amount) -> None:
        got = read_numbers(cells)
        self.assertEqual((got.unit_price, got.qty, got.amount), (price, qty, amount), cells)

    def test_three_cells(self) -> None:
        self.check(["3,500", "2", "7,000"], 3500, 2, 7000)
        self.check(["3.500", "2", "7.000#"], 3500, 2, 7000)

    def test_price_and_quantity_glued(self) -> None:
        self.check(["5,0001", "5,000"], 5000, 1, 5000)
        self.check(["1,9803", "5,940"], 1980, 3, 5940)
        self.check(["6001", "600"], 600, 1, 600)

    def test_missing_quantity_is_filled_by_division(self) -> None:
        self.check(["2,000", "6,000"], 2000, 3, 6000)
        self.check(["2,000", "]", "2,000"], 2000, 1, 2000)

    def test_misread_quantity_is_corrected(self) -> None:
        self.check(["7,340", "22", "14,680"], 7340, 2, 14680)

    def test_noise_before_price(self) -> None:
        self.check(["87,340", "1", "7,340"], 7340, 1, 7340)

    def test_cut_or_marked_amount(self) -> None:
        self.check(["7,340", "1", "7,34"], 7340, 1, 7340)
        self.check(["7,300", "1", "7,3001"], 7300, 1, 7300)
        self.check(["1,000", "2"], 1000, 2, 2000)

    def test_only_amount_keeps_quantity_unknown(self) -> None:
        self.check(["1,000"], None, None, 1000)

    def test_decimal_quantity(self) -> None:
        self.check(["1,700", "10.000", "17,000"], 1700, 10, 17000)
        self.check(["1,500", "12.400", "18,600"], 1500, 12.4, 18600)


class LineTest(unittest.TestCase):
    def test_split_tail_keeps_number_in_name(self) -> None:
        self.assertEqual(split_tail("물티슈 90  7,300  1  7,300"), ("물티슈 90", ["7,300", "1", "7,300"]))
        self.assertEqual(split_tail("소면  500g"), ("소면  500g", []))
        self.assertEqual(split_tail("방향제3,000  1  3,000"), ("방향제", ["3,000", "1", "3,000"]))

    def test_clean_name(self) -> None:
        self.assertEqual(clean_name("001 깐마늘"), ("깐마늘", False))
        self.assertEqual(clean_name("04*새우"), ("새우", True))
        self.assertEqual(clean_name("30구 달걀"), ("30구 달걀", False))

    def test_header_and_stop(self) -> None:
        for line in ("NO.  상품명  단가  수량  급액", "품명  단가수량  금액", "메뉴  수량  금액"):
            self.assertTrue(is_header(line), line)
        for line in ("압  계:  5,000", "과세불품:  1,000", "(*)할인금액:  -500", "부  가  세  100"):
            self.assertTrue(is_stop(line), line)
        for line in ("01 계란  5,000", "에누리(행사)  -500", "깐마늘  3,500"):
            self.assertFalse(is_stop(line), line)

    def test_date(self) -> None:
        self.assertEqual(find_date(["판매일:26-03-0518:20,목요일"]), "2026-03-05")
        self.assertEqual(find_date(["거래일시:2026년03월05일 20:29"]), "2026-03-05")
        self.assertEqual(find_date(["교환/환불 14일(03월19일)이내", "[POS 1000000]  2026.03.05 17:50"]), "2026-03-05")
        self.assertIsNone(find_date(["123-45-67890", "26-13-40"]))

    def test_total_is_paid_amount(self) -> None:
        self.assertEqual(find_total(["합계  10,000", "할인  -2,000", "결제대상금액  8,000"], []), 8000)
        self.assertEqual(find_total(["합  계  B.500", "신용카드지불:  8,500", "승인금액: 8,500  [일시불]"], []), 8500)
        self.assertIsNone(find_total(["감사합니다"], []))


class PackTest(unittest.TestCase):
    def check(self, raw: str, amount, unit, pieces, count) -> None:
        got = read_pack(raw)
        self.assertEqual((got.amount, got.amount_unit, got.pieces, got.unit), (amount, unit, pieces, count), raw)

    def test_volume(self) -> None:
        self.check("설탕 1.5kg", 1500, "g", None, None)
        self.check("우유 900m|", 900, "ml", None, None)
        self.check("식용유1.8L", 1800, "ml", None, None)
        self.check("밀가루2.5k9", 2500, "g", None, None)
        self.check("비스킷 439", 43, "g", None, None)

    def test_pieces(self) -> None:
        self.check("요거트80g*16", 80, "g", 16, None)
        self.check("특란30구", None, None, 30, None)
        self.check("요거트 4+2입", None, None, 6, None)

    def test_unit(self) -> None:
        self.check("감자1봉지", None, None, None, "봉")
        self.check("오이 3개", None, None, 3, "개")
        self.check("양파1망", None, None, None, None)
        self.check("토마토100g당", None, None, None, None)


class NameTest(unittest.TestCase):
    def name(self, raw: str):
        return matcher().match(raw).name

    def test_word_lists_point_to_dictionary(self) -> None:
        self.assertEqual({n for n in words.EXTRA_ALIASES.values() if n not in default_units()}, set())

    def test_exact_and_alias(self) -> None:
        for raw, name in {"햇살)국산깐마늘 200G": "마늘", "안심신선특란30구": "달걀", "수입)양파1망": "양파", "상추(적,청) 1봉": "상추"}.items():
            self.assertEqual(self.name(raw), name, raw)

    def test_last_word_wins(self) -> None:
        self.assertEqual(self.name("우유식빵"), "식빵")
        self.assertEqual(self.name("대추방울토마토"), "방울토마토")
        self.assertEqual(self.name("플레인요거트딸기"), "요거트")

    def test_finished_goods_are_not_linked(self) -> None:
        for raw in ("딸기맛웨하스", "고구마케이크", "사과쥬스", "감자칩 사워크림", "바나나맛우유", "김치만두", "코코스트위스트", "3분카레"):
            found = matcher().match(raw)
            self.assertIsNone(found.name, raw)
            self.assertTrue(found.is_food, raw)

    def test_nonfood(self) -> None:
        for raw in ("재사용봉투 20L", "주방세제 1kg", "물티슈", "딸기향 핸드크림"):
            self.assertFalse(matcher().match(raw).is_food, raw)

    def test_misread_name_is_a_guess(self) -> None:
        for raw, name in {"앙파": "양파", "브트콜리": "브로콜리", "바니나": "바나나"}.items():
            found = matcher().match(raw)
            self.assertEqual(found.name, name)
            self.assertTrue(found.guess, "추측이면 확인 필요로 둔다")

    def test_jamo(self) -> None:
        self.assertEqual(jamo("양파"), "ㅇㅑㅇㅍㅏ")
        self.assertEqual(jamo_similarity("양파", "양파"), 1)
        self.assertGreater(jamo_similarity("앙파", "양파"), jamo_similarity("대파", "양파"))

    def test_jamo_limit_only_skips_scores_below_it(self) -> None:
        names = ("양파", "앙파", "대파", "브로콜리", "브트콜리", "바나나", "바니나", "방울토마토")
        for a in names:
            for b in names:
                score = jamo_similarity(a, b)
                self.assertIn(jamo_similarity(a, b, 0.84), (score,) if score >= 0.84 else (score, 0.0), (a, b))


class FallbackTest(unittest.TestCase):
    """LLM이 실패했을 때 보여 줄 예비 결과."""

    def test_every_item_needs_review_and_store_is_empty(self) -> None:
        # 규칙만으로는 확실하다고 본 품목이 있어야 시험이 된다
        self.assertFalse(all(item["needs_review"] for item in items(ONE_LINE)))
        result = fallback_result(ONE_LINE + "승인번호: 00000000\n")
        self.assertTrue(result.fallback)
        self.assertEqual([item.needs_review for item in result.items], [True] * 3)
        self.assertEqual((result.store_name, result.purchased_at, result.total_price), (None, "2026-03-05", 6480))
        self.assertEqual([(item.name, item.price) for item in result.items], [("두부", 1980), (None, 2500), (None, 2000)])

    def test_no_food(self) -> None:
        text = "상품명  단가  수량  금액\n고무장갑  2,000  1  2,000\n합계  2,000\n승인번호: 00000000\n"
        self.assertEqual([item["is_food"] for item in items(text)], [False])
        for text in (text, "승인번호: 00000000", ""):
            self.assertIsNone(fallback_result(text), text)

    def test_order_capture_is_not_read(self) -> None:
        # 배송 정보를 뺀 뒤의 글자다. 규칙은 상품 이름과 금액을 품목으로 읽어 버린다
        order = "주문내역\n2026.12.24 주문\n배송완료\n국산 양파 1.5kg  4,980  1  4,980\n장바구니 담기\n총 결제금액  4,980\n"
        self.assertTrue(items(order))
        self.assertIsNone(fallback_result(order))
        # 카드 승인번호가 같이 찍힌 주문내역도, 영수증인지 알 수 없는 글자도 읽지 않는다
        self.assertIsNone(fallback_result(order + "승인번호  00000000\n"))
        self.assertIsNone(fallback_result(ONE_LINE.replace("면세", "")))


class ReceiptTest(unittest.TestCase):
    def test_two_line_layout(self) -> None:
        result = extract(TWO_LINE).result
        self.assertEqual((result.store_name, result.purchased_at, result.total_price), ("햇살마트", "2026-03-05", 15490))
        garlic, cookie, eggs = items(TWO_LINE)
        self.assertEqual((garlic["raw_name"], garlic["name"], garlic["quantity"], garlic["price"]), ("햇살)깐마늘200g", "마늘", 2, 7000))
        self.assertEqual((garlic["package_amount"], garlic["amount_unit"], garlic["unit"]), (200, "g", "g"))
        self.assertEqual((cookie["name"], cookie["unmatched"], cookie["price"]), (None, True, 1500))
        # 30구 한 판은 달걀 30개다. 끝의 할인금액 안내는 마지막 품목에서 빼지 않는다
        self.assertEqual((eggs["name"], eggs["quantity"], eggs["unit"], eggs["price"]), ("달걀", 30, "개", 6990))

    def test_discount_goes_to_item_above(self) -> None:
        tofu, juice, gloves = items(ONE_LINE)
        self.assertEqual((tofu["name"], tofu["quantity"], tofu["price"]), ("두부", 2, 1980))
        self.assertEqual((juice["name"], juice["is_food"], juice["price"]), (None, True, 2500))
        self.assertFalse(gloves["is_food"])
        self.assertEqual(extract(ONE_LINE).result.total_price, 6480)

    def test_goods_store_uses_code_length(self) -> None:
        cookie, cloth = items(BRACKET)
        self.assertEqual((cookie["is_food"], cookie["quantity"], cookie["price"]), (True, 2, 2000))
        self.assertFalse(cloth["is_food"])

    def test_numbers_shifted_to_code_line(self) -> None:
        text = BRACKET.replace("[100000001]\n행주 3매입  1,000  1  1,000", "[100000001]  1,000  1  1,000\n행주 3매입")
        self.assertEqual([item["price"] for item in items(text)], [2000, 1000])

    def test_code_line_before_name(self) -> None:
        text = "상품명  단가  수량  금액\n8800000000011  1,300  1  1,300\n소면  500g\n8800000000028  600  2  1,200\n두부\n합계  2,500\n"
        self.assertEqual([(i["name"], i["quantity"], i["price"]) for i in items(text)], [("소면", 1, 1300), ("두부", 2, 1200)])

    def test_restaurant_menu_is_not_ingredient(self) -> None:
        text = "햇살분식\n메뉴명  수량  금액\n참치김밥  1  4,000\n새우  1  5,000\n합계  9,000\n"
        self.assertEqual([item["name"] for item in items(text)], [None, None])

    def test_no_items(self) -> None:
        for text in ("", "감사합니다", "신용카드전표\n승인금액  5,000"):
            self.assertEqual(extract(text).result.items, [])

    def test_masked_lines_are_not_items(self) -> None:
        self.assertEqual(read_receipt("상품명  단가  수량  금액\n[회원이름]  [회원번호]\n두부  1,000  1  1,000").items[0].name, "두부")


if __name__ == "__main__":
    unittest.main()
