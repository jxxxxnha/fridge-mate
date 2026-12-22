import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createLoader } from "./load-module.mjs";

// 홈 냉장고 문의 매일 바뀌는 자석 (DESIGN-4). 시안의 daily-magnets.js에 "하나는 알파벳, 하나는 과일·채소" 규칙을 더했다
const { dailyMagnets, POOL } = createLoader()("lib/daily-magnets");

const here = path.dirname(fileURLToPath(import.meta.url));
const original = createRequire(import.meta.url)(
  path.join(here, "../../docs/design/fridge-recipe/motion-demo/daily-magnets.js"),
);
const magnetsFolder = path.join(here, "../public/design/magnets");

const USERS = ["", "demo", "6f1c2a9e-3b7d-4e1a-9c2f-8d5b0a7e4c13"];

function addDays(iso, days) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

// 2026-12-01부터 400일 (윤년 2028-02-29도 지나가게 2028년까지 몇 날 더한다)
const DATES = [
  ...Array.from({ length: 400 }, (_, index) => addDays("2026-12-01", index)),
  "2028-02-28",
  "2028-02-29",
  "2028-03-01",
  "1970-01-01",
  "1969-12-31",
];

test("고르는 자석은 시안과 같은 알파벳 소문자 26개와 과일·채소 23개다", () => {
  assert.equal(POOL.length, 49);
  assert.deepEqual(POOL, original.POOL);
  assert.ok(POOL.every((magnet) => !magnet.file.startsWith("numbers/")));
});

test("날마다 하나는 알파벳, 하나는 과일·채소이고, 어느 쪽이 알파벳인지는 날마다 바뀐다", () => {
  for (const userId of USERS) {
    let letterOnMemo = 0;
    for (const iso of DATES) {
      const { memo, polaroid } = dailyMagnets(iso, { userId });
      assert.deepEqual([memo.kind, polaroid.kind].sort(), ["letter", "produce"], `${iso} ${userId}`);
      if (memo.kind === "letter") letterOnMemo += 1;
    }
    // 405일 중 한쪽으로 크게 쏠리지 않는다 (반반에 가깝다)
    assert.ok(letterOnMemo > DATES.length * 0.4 && letterOnMemo < DATES.length * 0.6, `${userId} ${letterOnMemo}`);
  }
});

test("알파벳은 26일, 과일·채소는 23일 동안 같은 것이 다시 나오지 않는다", () => {
  for (const userId of USERS) {
    const days = Array.from({ length: 26 }, (_, index) => dailyMagnets(addDays("2026-12-23", index), { userId }));
    const pick = (magnets, kind) => (magnets.memo.kind === kind ? magnets.memo : magnets.polaroid).name;
    assert.equal(new Set(days.map((magnets) => pick(magnets, "letter"))).size, 26, userId);
    assert.equal(new Set(days.slice(0, 23).map((magnets) => pick(magnets, "produce"))).size, 23, userId);
  }
});

test("모든 자석 그림이 web/public/design/magnets에 있다", () => {
  for (const magnet of POOL) {
    assert.ok(fs.existsSync(path.join(magnetsFolder, magnet.file)), magnet.file);
  }
  for (let digit = 0; digit <= 9; digit++) {
    assert.ok(fs.existsSync(path.join(magnetsFolder, `numbers/${digit}.webp`)), `numbers/${digit}.webp`);
  }
});

test("같은 날에는 몇 번을 불러도 같고, 한 화면의 두 자석은 서로 다르다", () => {
  for (const iso of DATES) {
    const first = dailyMagnets(iso, { userId: "demo" });
    assert.deepEqual(dailyMagnets(iso, { userId: "demo" }), first);
    assert.notEqual(first.memo.file, first.polaroid.file, iso);
  }
});

test("어제와 오늘 자석이 겹치지 않는다", () => {
  for (const userId of USERS) {
    for (const iso of DATES) {
      const today = dailyMagnets(iso, { userId });
      const yesterday = dailyMagnets(addDays(iso, -1), { userId });
      const yesterdayFiles = [yesterday.memo.file, yesterday.polaroid.file];
      assert.ok(!yesterdayFiles.includes(today.memo.file), `${iso} ${userId}`);
      assert.ok(!yesterdayFiles.includes(today.polaroid.file), `${iso} ${userId}`);
    }
  }
});

test("기울기는 -12도에서 12도 사이의 정수이고, -0이 나오지 않는다", () => {
  for (const iso of DATES) {
    for (const magnet of Object.values(dailyMagnets(iso, { userId: "demo" }))) {
      assert.ok(Number.isInteger(magnet.rotate) && magnet.rotate >= -12 && magnet.rotate <= 12, `${iso} ${magnet.rotate}`);
      assert.ok(!Object.is(magnet.rotate, -0), iso);
    }
  }
});

test("사람마다 같은 날 다른 자석이 나온다", () => {
  const days = DATES.slice(0, 30);
  const same = days.filter((iso) => {
    const a = dailyMagnets(iso, { userId: "a" });
    const b = dailyMagnets(iso, { userId: "b" });
    return a.memo.file === b.memo.file && a.polaroid.file === b.polaroid.file;
  });
  assert.ok(same.length < days.length / 2, `${same.length}일이 같다`);
});
