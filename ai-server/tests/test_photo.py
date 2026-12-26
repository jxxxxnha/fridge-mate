"""식재료 사진 인식 흐름(AI-11, #129) 시험. 진짜 VLM은 부르지 않는다.

영수증 시험(test_receipt.py)의 가짜 LLM 서버와 요청 보내는 방법을 같이 쓴다.
사진을 진짜로 다시 그리는 시험은 OpenCV가 필요해서, 없으면(내 컴퓨터) 건너뛰고 Docker 안에서 돌린다.
실행: ai-server 폴더에서 python -m unittest discover -s tests
"""

import base64
import importlib.util
import json
import unittest
from unittest import mock

# 이름을 바로 가져오면 영수증 시험이 여기서 한 번 더 돈다. discover가 tests 폴더를 찾는 길에 넣어 준다
import test_receipt as shared

from app import llm, photo, recognize
from app.config import Settings, get_settings
from app.image_fetch import ImageFetchError
from app.ocr import OcrError
from app.photo_prompt import ANSWER_SCHEMA
from app.schemas import RecognitionResult

VLM_KEY = "FAKE-VLM-KEY-5432"
PLACE = b"GPS-SECRET-PLACE"


def seen(**changes) -> dict:
    return {
        "raw_name": "고소한 두유 950ml", "is_food": True, "name": "두유", "quantity": 1, "unit": "팩",
        "package_amount": 950, "amount_unit": "ml", "date_text": "2099.03.05까지", "date_kind": "expiry",
        "expires_at": "2099-03-05", "needs_review": False, **changes,
    }


POTATO = seen(raw_name="감자", name="감자", quantity=2, unit="개", package_amount=None, amount_unit=None,
              date_text=None, date_kind=None, expires_at=None)


def answer(*items: dict) -> bytes:
    return shared.interaction(json.dumps({"items": list(items)}, ensure_ascii=False))


class PhotoApiTest(shared.LlmServerCase):
    """진짜 모드의 /recognize/photo를 요청부터 응답까지 확인한다."""

    IMAGE_URL = shared.ReceiptApiTest.IMAGE_URL

    def setUp(self):
        super().setUp()
        self.reply(answer(seen(), POTATO))
        self.use_mode(mock_mode=False)
        self.patch(photo, "fetch_image", mock.AsyncMock(return_value=b"original" + PLACE))
        self.patch(photo, "_redraw", lambda image: b"redrawn")

    def use_mode(self, mock_mode: bool):
        settings = Settings(
            ai_server_secret=get_settings().ai_server_secret, supabase_url=get_settings().supabase_url,
            mock_mode=mock_mode, llm_api_key=shared.API_KEY, vlm_api_key=VLM_KEY,
        )
        self.patch(recognize, "get_settings", lambda: settings)
        self.patch(photo, "get_settings", lambda: settings)

    def post(self, path: str = "/recognize/photo", **body) -> tuple[int, dict]:
        return shared.ReceiptApiTest.post(self, path, **body)

    def assertClean(self, *texts: str):
        for text in texts:
            for secret in ("두유", "감자", "2099", shared.TOKEN, shared.API_KEY, VLM_KEY, "recognition-images",
                           "original", "redrawn", base64.b64encode(b"redrawn").decode()):
                self.assertNotIn(secret, text)

    def assertFailed(self, message: str):
        status, body = self.post()
        self.assertEqual(status, 500)
        self.assertIn(message, body["detail"])
        self.assertIn("식재료 사진 인식 실패", self.logged)
        self.assertIn(message, self.logged)
        self.assertClean(body["detail"], self.logged)

    def test_normal(self):
        status, body = self.post()
        self.assertEqual(status, 200)
        self.assertEqual(
            {key: body[key] for key in ("source_type", "store_name", "purchased_at", "total_price")},
            {"source_type": "photo", "store_name": None, "purchased_at": None, "total_price": None},
        )
        # 답에만 있는 date_text, date_kind는 결과에 들어가지 않는다
        self.assertEqual(body["items"][0], {
            "raw_name": "고소한 두유 950ml", "name": "두유", "unmatched": False, "is_food": True, "quantity": 1,
            "unit": "팩", "package_amount": 950, "amount_unit": "ml", "price": None, "expires_at": "2099-03-05",
            "needs_review": False, "confidence": None,
        })
        self.assertEqual((body["items"][1]["quantity"], body["items"][1]["expires_at"]), (2, None))
        RecognitionResult.model_validate(body)
        self.assertIn("토큰 입력 100 출력 23, 품목 2", self.logged)
        self.assertClean(self.logged)

    def test_only_redrawn_photo_goes_to_vlm(self):
        self.post()
        (headers, body), = self.server.requests
        self.assertEqual({key.lower(): value for key, value in headers.items()}["x-goog-api-key"], VLM_KEY)
        self.assertEqual(body["model"], "gemini-helium")
        self.assertEqual(body["generation_config"], {"thinking_level": "minimal"})  # 온도는 보내지 않는다
        self.assertIs(body["store"], False)
        self.assertEqual(body["response_format"]["schema"], ANSWER_SCHEMA)
        text, image = body["input"]
        self.assertIn("명태", text["text"])
        self.assertIn("어묵", text["text"])
        self.assertEqual(image, {
            "type": "image", "mime_type": "image/jpeg", "data": base64.b64encode(b"redrawn").decode(),
        })
        self.assertNotIn(shared.TOKEN, json.dumps(body))

    def test_one_broken_item_does_not_drop_the_rest(self):
        self.reply(answer(seen(raw_name=""), seen(name="지어낸 이름", quantity=-1, expires_at="2026-02-30"), POTATO))
        status, body = self.post()
        self.assertEqual((status, len(body["items"])), (200, 2))
        broken = body["items"][0]
        self.assertEqual((broken["name"], broken["quantity"], broken["expires_at"]), (None, None, None))
        self.assertTrue(broken["unmatched"] and broken["needs_review"])
        self.assertClean(self.logged)

    def test_nothing_to_eat(self):
        self.reply(answer())
        status, body = self.post()
        self.assertEqual((status, body["source_type"], body["items"]), (200, "photo", []))

    def test_unusable_answers(self):
        for message, text in {
            "JSON이 아니다": "두유를 찾았습니다",
            "items 목록이 없다": '{"foods": ["두유"]}',
            "RecursionError": "[" * 200_000,
        }.items():
            with self.subTest(message):
                self.reply(shared.interaction(text))
                self.assertFailed(message)

    def test_unexpected_parse_error_does_not_leak_answer(self):
        with mock.patch.object(photo, "parse_answer", side_effect=ValueError("두유")):
            self.assertFailed("오류가 났다 (ValueError)")

    def test_vlm_call_fails(self):
        self.reply("두유".encode(), status=429)
        self.assertFailed("429 오류")
        self.assertEqual(len(self.server.requests), 1)
        self.patch(llm, "GEMINI_URL", "http://127.0.0.1:1/")
        self.assertFailed("연결하지 못했다")

    def test_download_or_redraw_fails(self):
        with mock.patch.object(photo, "_redraw", side_effect=OcrError("사진을 열지 못했다")):
            self.assertFailed("사진을 열지 못했다")
        with mock.patch.object(photo, "fetch_image", side_effect=ImageFetchError("사진이 비어 있다")):
            status, body = self.post()
        self.assertEqual((status, body["detail"]), (500, "사진을 받지 못했다: 사진이 비어 있다"))
        self.assertClean(self.logged)
        self.assertEqual(self.server.requests, [])

    def test_mock_mode_does_not_call_vlm(self):
        self.assertEqual(self.post(mock_scenario="normal")[0], 400)
        self.use_mode(mock_mode=True)
        self.patch(recognize, "MOCK_DELAY_SECONDS", (0, 0))
        status, body = self.post()
        self.assertEqual((status, body["source_type"]), (200, "photo"))
        self.assertTrue(any(item["expires_at"] for item in body["items"]))
        self.assertEqual(self.post(mock_scenario="empty")[1]["items"], [])
        self.assertEqual(self.post(mock_scenario="error")[0], 500)
        self.assertEqual(self.server.requests, [])
        photo.fetch_image.assert_not_awaited()


@unittest.skipUnless(importlib.util.find_spec("cv2"), "OpenCV가 없는 곳에서는 건너뜀 (Docker 안에서 돌린다)")
class RedrawTest(unittest.TestCase):
    def photo(self, width: int, height: int, extension: str = ".jpg") -> bytes:
        import cv2
        import numpy as np

        # 왼쪽 반만 하얗다. 돌아갔는지 볼 수 있다
        image = np.zeros((height, width, 3), np.uint8)
        image[:, : width // 2] = 255
        return cv2.imencode(extension, image)[1].tobytes()

    def with_exif(self, jpeg: bytes, orientation: int) -> bytes:
        """회전 정보와 지어낸 장소 글자가 든 EXIF를 붙인다."""
        entry = lambda tag, kind, count, value: (  # noqa: E731
            tag.to_bytes(2, "big") + kind.to_bytes(2, "big") + count.to_bytes(4, "big") + value)
        tiff = (b"MM\x00\x2a" + (8).to_bytes(4, "big") + (2).to_bytes(2, "big")
                + entry(0x010E, 2, len(PLACE), (38).to_bytes(4, "big"))
                + entry(0x0112, 3, 1, orientation.to_bytes(2, "big") + b"\0\0")
                + (0).to_bytes(4, "big") + PLACE)
        body = b"Exif\0\0" + tiff
        return jpeg[:2] + b"\xff\xe1" + (len(body) + 2).to_bytes(2, "big") + body + jpeg[2:]

    def shape(self, jpeg: bytes) -> tuple[int, int]:
        import cv2
        import numpy as np

        height, width = cv2.imdecode(np.frombuffer(jpeg, np.uint8), cv2.IMREAD_COLOR).shape[:2]
        return width, height

    def test_photo_info_is_dropped_and_rotation_is_applied(self):
        original = self.with_exif(self.photo(400, 200), orientation=6)
        self.assertIn(PLACE, original)
        redrawn = photo._redraw(original)
        self.assertNotIn(PLACE, redrawn)
        self.assertNotIn(b"Exif", redrawn)
        self.assertEqual(redrawn[:2], b"\xff\xd8")
        self.assertEqual(self.shape(redrawn), (200, 400))

    def test_big_photo_is_shrunk_and_small_one_is_not(self):
        self.assertEqual(self.shape(photo._redraw(self.photo(3200, 1000))), (1600, 500))
        self.assertEqual(self.shape(photo._redraw(self.photo(800, 600, ".png"))), (800, 600))

    def test_not_a_photo(self):
        for content in (b"", b"<html>not a photo</html>"):
            with self.subTest(content), self.assertRaises(OcrError):
                photo._redraw(content)


if __name__ == "__main__":
    unittest.main()
