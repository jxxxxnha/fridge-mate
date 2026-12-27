// 인식 시간 제한의 순서 (AI-12 #130, 설계 문서 6-4).
// 안쪽이 먼저 끝나야 화면에 "인식 실패"가 뜨고, 답을 받을 사람이 없는 LLM 호출이 생기지 않는다.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8")

/** 파일에 적힌 숫자 상수를 읽는다. 세 값이 서로 다른 언어의 파일에 있어서 글자로 찾는다 */
function constant(path, name) {
  const found = read(path).match(new RegExp(`^(?:export const )?${name} = ([\\d_.]+)$`, "m"))
  assert.ok(found, `${path}에 ${name}이 없음`)
  return Number(found[1].replaceAll("_", ""))
}

const AI = "../../ai-server/app/timeouts.py"
const llm = constant(AI, "LLM_TIMEOUT_SECONDS")
const minLlm = constant(AI, "MIN_LLM_SECONDS")
const rules = constant(AI, "RULES_SECONDS")
const aiServer = constant(AI, "RECOGNITION_TIMEOUT_SECONDS")
const mockTimeout = constant(AI, "MOCK_TIMEOUT_SECONDS")
const web = constant("../src/lib/ai-server.ts", "AI_TIMEOUT_MS") / 1000
const route = constant("../src/app/api/recognitions/analyze/route.ts", "maxDuration")
// Hobby 요금제에서 Fluid compute를 켰을 때의 함수 제한 (Vercel 문서, 2026-12-23 확인)
const VERCEL_LIMIT = 300

test("시간 제한은 안쪽부터 짧다", () => {
  assert.ok(minLlm < llm && llm < aiServer && aiServer < web && web < route && route <= VERCEL_LIMIT)
})

test("긴 영수증을 읽은 뒤에도 LLM을 끝까지 기다릴 수 있다", () => {
  // Railway에서 61줄 영수증의 사진 받기와 글자 읽기가 11~13초 걸렸다 (#128)
  // LLM이 실패하면 규칙으로 예비 결과를 만들 시간도 남긴다 (#282)
  assert.ok(aiServer - llm - rules >= 14)
})

test("바깥쪽에는 답을 주고받고 저장할 여유가 있다", () => {
  assert.ok(web - aiServer >= 5, "AI 서버가 그만둔 뒤 답이 돌아올 시간")
  assert.ok(route - web >= 10, "임시 주소 만들기와 저장에 쓸 시간")
})

test("가짜 응답의 timeout은 web이 먼저 끊을 만큼 길다", () => {
  assert.ok(mockTimeout > web)
})
