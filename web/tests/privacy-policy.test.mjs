import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { createLoader } from "./load-module.mjs"

// 처리방침 화면의 문구(lib/privacy-policy.ts)가 PRIV-1 문서(docs/개인정보_문구.md)와 같은지 본다 (PRIV-3).
// 한쪽만 고치면 여기서 실패한다.

const { PRIVACY_POLICY, PRIVACY_CONTACT } = createLoader()("lib/privacy-policy")
const docPath = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../docs/개인정보_문구.md")

/**
 * 문서의 "## 개인정보 처리방침" 부분을 화면 데이터와 같은 모양으로 읽는다.
 * "###"는 칸 제목, 표는 목록, 나머지 줄은 문단이다. 표의 첫 줄(칸 이름)과 구분 줄은 뺀다. 굵게(**)는 글자만 남긴다
 */
function readPolicyFromDoc() {
  const lines = fs.readFileSync(docPath, "utf8").split(/\r?\n/)
  const start = lines.indexOf("## 개인정보 처리방침")
  assert.notEqual(start, -1, "문서에 '## 개인정보 처리방침' 제목이 없음")

  const sections = []
  let tableRow = 0
  for (const line of lines.slice(start + 1)) {
    if (line.startsWith("## ")) break
    if (line.startsWith("### ")) {
      sections.push({ title: line.slice(4).trim(), blocks: [] })
      tableRow = 0
      continue
    }
    const section = sections.at(-1)
    if (!section) continue

    if (line.startsWith("|")) {
      tableRow += 1
      if (tableRow <= 2) continue
      const [term, detail] = line.split("|").slice(1, -1).map((cell) => cell.trim())
      if (tableRow === 3) section.blocks.push({ kind: "list", items: [] })
      section.blocks.at(-1).items.push({ term, detail })
      continue
    }
    tableRow = 0
    if (line.trim()) section.blocks.push({ kind: "text", text: line.trim().replaceAll("**", "") })
  }
  return sections
}

const docSections = readPolicyFromDoc()

test("처리방침 문구가 PRIV-1 문서와 같다", () => {
  const withoutContact = docSections.filter((section) => section.title !== PRIVACY_CONTACT.title)
  assert.deepEqual(PRIVACY_POLICY, withoutContact)
})

test("문의 칸이 문서와 맞다", () => {
  const contact = docSections.find((section) => section.title === PRIVACY_CONTACT.title)
  assert.ok(contact, "문서에 '### 문의'가 없음")
  assert.equal(contact.blocks.length, 1)
  const { text } = contact.blocks[0]
  const prefix = `${PRIVACY_CONTACT.label}: `
  assert.ok(text.startsWith(prefix), text)
  if (PRIVACY_CONTACT.email === null) {
    // 이메일이 없으면 화면에서 칸을 빼고, 문서에는 자리 표시만 있다
    assert.match(text.slice(prefix.length), /^\[.+\]$/)
  } else {
    assert.equal(text, `${prefix}${PRIVACY_CONTACT.email}`)
  }
})
