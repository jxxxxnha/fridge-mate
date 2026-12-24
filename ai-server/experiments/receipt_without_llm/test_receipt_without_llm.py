"""LLM 없이 영수증 품목 뽑기 시험 (#252). 영수증 글자는 모두 지어낸 것이다.

python -m unittest test_receipt_without_llm   (이 폴더에서)
"""

import csv
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import words  # noqa: E402
from extract import dictionary, extract, matcher  # noqa: E402
from layout import clean_name, find_date, find_total, is_header, is_stop, read_numbers, read_receipt, split_tail  # noqa: E402
from names import jamo, jamo_similarity, read_pack  # noqa: E402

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


def items(text: str, fuzzy: str = "jamo") -> list[dict]:
    return [item.model_dump() for item in extract(text, fuzzy).result.items]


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
    def name(self, raw: str, fuzzy: str = "jamo"):
        return matcher(fuzzy).match(raw).name

    def test_word_lists_point_to_dictionary(self) -> None:
        self.assertEqual({n for n in words.EXTRA_ALIASES.values() if n not in dictionary()}, set())

    def test_exact_and_alias(self) -> None:
        for raw, name in {"햇살)국산깐마늘 200G": "마늘", "안심신선특란30구": "달걀", "수입)양파1망": "양파", "상추(적,청) 1봉": "상추"}.items():
            self.assertEqual(self.name(raw, "none"), name, raw)

    def test_last_word_wins(self) -> None:
        self.assertEqual(self.name("우유식빵", "none"), "식빵")
        self.assertEqual(self.name("대추방울토마토", "none"), "방울토마토")
        self.assertEqual(self.name("플레인요거트딸기", "none"), "요거트")

    def test_finished_goods_are_not_linked(self) -> None:
        for raw in ("딸기맛웨하스", "고구마케이크", "사과쥬스", "감자칩 사워크림", "바나나맛우유", "김치만두", "코코스트위스트", "3분카레"):
            found = matcher().match(raw)
            self.assertIsNone(found.name, raw)
            self.assertTrue(found.is_food, raw)

    def test_nonfood(self) -> None:
        for raw in ("재사용봉투 20L", "주방세제 1kg", "물티슈", "딸기향 핸드크림"):
            self.assertFalse(matcher().match(raw).is_food, raw)

    def test_fuzzy_modes(self) -> None:
        self.assertIsNone(self.name("앙파", "none"))
        for raw, name in {"앙파": "양파", "브트콜리": "브로콜리", "바니나": "바나나"}.items():
            found = matcher("jamo").match(raw)
            self.assertEqual(found.name, name)
            self.assertTrue(found.guess, "추측이면 확인 필요로 둔다")
        with self.assertRaises(ValueError):
            type(matcher())(dictionary(), {}, "모름")

    def test_jamo(self) -> None:
        self.assertEqual(jamo("양파"), "ㅇㅑㅇㅍㅏ")
        self.assertEqual(jamo_similarity("양파", "양파"), 1)
        self.assertGreater(jamo_similarity("앙파", "양파"), jamo_similarity("대파", "양파"))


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


class RunTest(unittest.TestCase):
    def run_cli(self, *args: str) -> subprocess.CompletedProcess:
        return subprocess.run([sys.executable, "-B", str(HERE / "run.py"), *args], capture_output=True, encoding="utf-8")

    def test_writes_results_without_printing_text(self) -> None:
        with tempfile.TemporaryDirectory() as folder:
            ocr, out = Path(folder, "ocr"), Path(folder, "out")
            ocr.mkdir()
            (ocr / "RK00001.txt").write_text(TWO_LINE, encoding="utf-8")
            done = self.run_cli("--ocr", str(ocr), "--out", str(out), "--fuzzy", "none")
            self.assertEqual(done.returncode, 0, done.stderr)
            self.assertNotIn("마늘", done.stdout + done.stderr)
            self.assertEqual(len(json.loads((out / "RK00001.json").read_text(encoding="utf-8"))["items"]), 3)
            with (out / "_meta.csv").open(encoding="utf-8", newline="") as file:
                rows = list(csv.DictReader(file))
            self.assertEqual((rows[0]["file"], rows[0]["cost_usd"]), ("RK00001", "0"))

    def test_refuses_folder_inside_repo(self) -> None:
        done = self.run_cli("--ocr", str(HERE), "--out", str(HERE / "out"))
        self.assertNotEqual(done.returncode, 0)
        self.assertFalse((HERE / "out").exists())


if __name__ == "__main__":
    unittest.main()
