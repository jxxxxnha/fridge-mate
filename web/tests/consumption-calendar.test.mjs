import assert from "node:assert/strict";
import test from "node:test";
import { createLoader } from "./load-module.mjs";

// 마이페이지 소비 기록 캘린더 (시안 04). DB 함수 consumption_calendar의 값을 읽고 한 달 캘린더를 만든다
const {
  parseMonthRecords,
  resolveMonth,
  shiftMonth,
  firstDayOf,
  myPagePath,
  monthOfTimestamp,
  formatDayTitle,
  buildCalendarMonth,
  defaultSelectedDay,
  summarizeSaved,
  cookedTag,
  RECORD_LABELS,
  CELL_OBJECT_LIMIT,
} = createLoader()("lib/consumption-calendar");

const TODAY = "2026-12-16";

function finished(day, name, ingredientId, { status = "consumed", expiresAt = null, byCooking = false } = {}) {
  return { ingredientId, name, status, day, expiresAt, byCooking };
}
function cooked(day, title, ingredients, { imageUrl = null, usedUp = 0 } = {}) {
  return {
    title,
    imageUrl,
    day,
    ingredients: ingredients.map(([ingredientId, name]) => ({ ingredientId, name })),
    usedUp,
  };
}

test("기록 이름은 시안 v7 문구 · 용어 표를 따른다", () => {
  assert.deepEqual(RECORD_LABELS, { eaten: "직접 소비", cooked: "레시피 사용", discarded: "폐기" });
});

test("DB 함수 값을 읽는다. 맨 위 모양이 틀리면 null, 줄 하나가 틀리면 그 줄만 뺀다", () => {
  assert.equal(parseMonthRecords(null), null);
  assert.equal(parseMonthRecords([]), null);
  assert.equal(parseMonthRecords({ finished: [] }), null);
  assert.equal(parseMonthRecords({ finished: {}, cooked: [] }), null);

  const records = parseMonthRecords({
    finished: [
      { ingredient_id: 2, name: "달걀", status: "consumed", day: "2026-12-02", expires_at: "2026-12-05", by_cooking: false },
      { ingredient_id: 5, name: "대파", status: "discarded", day: "2026-12-07", expires_at: "2026-12-06", by_cooking: "true" },
      { ingredient_id: 3, name: "두부", status: "consumed", day: "2026-12-16", expires_at: "2026-02-30", by_cooking: true },
      { ingredient_id: 0, name: "영", status: "consumed", day: "2026-12-01" }, // 번호가 0
      { ingredient_id: 1.5, name: "소수", status: "consumed", day: "2026-12-01" },
      { ingredient_id: 7, name: " ", status: "consumed", day: "2026-12-01" }, // 이름이 비었다
      { ingredient_id: 8, name: "상태", status: "active", day: "2026-12-01" },
      { ingredient_id: 9, name: "날짜", status: "consumed", day: "2026-12-32" },
      { ingredient_id: 10, name: "시각", status: "consumed", day: "2026-12-01T00:00:00" },
      "문자열",
      null,
    ],
    cooked: [
      { recipe_id: 10, title: "두부 된장찌개", image_url: "https://example.com/a.jpg", day: "2026-12-16", ingredients: [{ ingredient_id: 3, name: "두부" }, { ingredient_id: "1", name: "양파" }, 5], used_up: 2 },
      { recipe_id: null, title: null, image_url: null, day: "2026-12-20", ingredients: "abc", used_up: "1" },
      { title: "", image_url: "", day: "2026-12-21", ingredients: [], used_up: -1 },
      { title: "날짜 없음", ingredients: [] },
      { title: "소수", day: "2026-12-22", ingredients: [], used_up: 1.5 },
      { title: "없음", day: "2026-12-23", ingredients: [] },
    ],
  });
  assert.deepEqual(records.finished, [
    { ingredientId: 2, name: "달걀", status: "consumed", day: "2026-12-02", expiresAt: "2026-12-05", byCooking: false },
    // "true" 문자열은 요리로 보지 않는다
    { ingredientId: 5, name: "대파", status: "discarded", day: "2026-12-07", expiresAt: "2026-12-06", byCooking: false },
    // 없는 소비기한은 모르는 것으로 둔다
    { ingredientId: 3, name: "두부", status: "consumed", day: "2026-12-16", expiresAt: null, byCooking: true },
  ]);
  // 다 쓴 재고 수(used_up)는 0 이상의 정수만 읽고, 아니면 0으로 둔다
  assert.deepEqual(records.cooked, [
    { title: "두부 된장찌개", imageUrl: "https://example.com/a.jpg", day: "2026-12-16", ingredients: [{ ingredientId: 3, name: "두부" }], usedUp: 2 },
    { title: null, imageUrl: null, day: "2026-12-20", ingredients: [], usedUp: 0 },
    { title: null, imageUrl: null, day: "2026-12-21", ingredients: [], usedUp: 0 },
    { title: "소수", imageUrl: null, day: "2026-12-22", ingredients: [], usedUp: 0 },
    { title: "없음", imageUrl: null, day: "2026-12-23", ingredients: [], usedUp: 0 },
  ]);
});

test("날짜 카드의 요리 줄 표시: 다 쓴 재고가 있으면 냉털 +N, 없으면 레시피 사용 (디자인 담당 결정)", () => {
  assert.equal(cookedTag(1), "냉털 +1");
  assert.equal(cookedTag(3), "냉털 +3");
  assert.equal(cookedTag(0), "레시피 사용");
});

test("주소의 달: 없거나 틀리면 이번 달, 이번 달 뒤면 이번 달, 가입한 달 앞이면 가입한 달", () => {
  assert.equal(resolveMonth(undefined, "2026-12", "2026-10"), "2026-12");
  for (const wrong of ["", "2026-13", "2026-00", "2026-1", "202612", "abc", "2026-11-01"]) {
    assert.equal(resolveMonth(wrong, "2026-12", "2026-10"), "2026-12", wrong);
  }
  assert.equal(resolveMonth(["2026-11", "2026-10"], "2026-12", "2026-10"), "2026-12");
  assert.equal(resolveMonth("2026-11", "2026-12", "2026-10"), "2026-11");
  assert.equal(resolveMonth("2026-10", "2026-12", "2026-10"), "2026-10");
  assert.equal(resolveMonth("2026-09", "2026-12", "2026-10"), "2026-10");
  assert.equal(resolveMonth("2027-01", "2026-12", "2026-10"), "2026-12");
  // 가입한 달이 이번 달보다 뒤로 잘못 들어와도 이번 달을 보여 준다
  assert.equal(resolveMonth("2026-11", "2026-12", "2027-03"), "2026-12");
  // 가입한 달을 모르면 앞쪽은 맞추지 않는다
  assert.equal(resolveMonth("2025-03", "2026-12", null), "2025-03");
  assert.equal(resolveMonth("2027-03", "2026-12", null), "2026-12");
});

test("달 옮기기, 1일, 주소", () => {
  assert.equal(shiftMonth("2027-01", -1), "2026-12");
  assert.equal(shiftMonth("2026-12", 1), "2027-01");
  assert.equal(shiftMonth("2026-03", -14), "2025-01");
  assert.equal(firstDayOf("2026-12"), "2026-12-01");
  assert.equal(myPagePath("2026-12", "2026-12"), "/my");
  assert.equal(myPagePath("2026-11", "2026-12"), "/my?month=2026-11");
});

test("DB 시각은 한국 시간 달로 바꾼다", () => {
  assert.equal(monthOfTimestamp("2026-11-30T15:00:00+00:00"), "2026-12"); // 한국 12월 1일 0시
  assert.equal(monthOfTimestamp("2026-11-30T14:59:59.999Z"), "2026-11");
  assert.equal(monthOfTimestamp("모름"), null);
  assert.equal(monthOfTimestamp(null), null);
  assert.equal(monthOfTimestamp(undefined), null);
});

test("날짜 카드 제목은 한국어로 쓴다 (디자인 담당 결정)", () => {
  assert.equal(formatDayTitle("2026-12-16"), "12월 16일 수요일");
  assert.equal(formatDayTitle("2027-01-03"), "1월 3일 일요일");
});

test("달마다 빈칸 수와 날 수가 맞다", () => {
  const empty = { finished: [], cooked: [] };
  const dec = buildCalendarMonth("2026-12", empty, TODAY);
  assert.equal(dec.title, "2026 · 12월"); // 시안 그대로
  assert.equal(dec.spokenTitle, "2026년 12월");
  assert.equal(dec.days[0].title, "12월 1일 화요일");
  assert.equal(dec.leadingBlanks, 2); // 12월 1일은 화요일
  assert.equal(dec.days.length, 31);
  assert.deepEqual(dec.counts, { eaten: 0, cooked: 0, discarded: 0 });
  assert.equal(buildCalendarMonth("2027-02", empty, TODAY).days.length, 28);
  assert.equal(buildCalendarMonth("2028-02", empty, TODAY).days.length, 29);
  assert.equal(buildCalendarMonth("2026-11", empty, TODAY).leadingBlanks, 0); // 11월 1일은 일요일
  assert.equal(buildCalendarMonth("2027-01", empty, TODAY).leadingBlanks, 5);
});

test("요리로 다 쓴 재고는 직접 소비로 세지 않고, 레시피 사용은 요리마다 쓴 재료 수를 더한다 (재료 개수 기준)", () => {
  const records = {
    finished: [
      finished("2026-12-02", "달걀", 2),
      finished("2026-12-02", "멸치", 12),
      finished("2026-12-07", "대파", 5, { status: "discarded", expiresAt: "2026-12-06" }),
      finished("2026-12-16", "두부", 3, { byCooking: true }),
      finished("2026-12-16", "팽이버섯", 4, { status: "discarded", expiresAt: "2026-12-15" }),
      finished("2026-11-30", "감자", 6), // 다른 달
    ],
    cooked: [
      cooked("2026-12-16", "두부 된장찌개", [[3, "두부"], [1, "양파"]], { usedUp: 1 }),
      cooked("2026-12-01", "양파볶음", [[1, "양파"]]),
      cooked("2026-11-30", "감자전", [[6, "감자"]]), // 다른 달
    ],
  };
  const calendar = buildCalendarMonth("2026-12", records, TODAY);
  // 레시피 사용: 된장찌개 재료 2개 + 양파볶음 재료 1개
  assert.deepEqual(calendar.counts, { eaten: 2, cooked: 3, discarded: 2 });

  const day16 = calendar.days[15];
  assert.equal(day16.day, "2026-12-16");
  assert.equal(day16.isToday, true);
  assert.deepEqual(day16.kinds, ["cooked", "discarded"]);
  assert.deepEqual(day16.entries, [
    { kind: "cooked", name: "두부 된장찌개", imageUrl: null, ingredients: "두부 · 양파", tag: "냉털 +1" },
    { kind: "discarded", name: "팽이버섯", photo: "/ingredients/enoki.webp", note: "1일 지남" },
  ]);
  assert.equal(day16.label, "12월 16일 수요일, 오늘, 레시피 사용 두부 된장찌개, 폐기 팽이버섯");
  // 다 쓴 재고가 없는 요리는 종류 이름을 쓴다
  assert.equal(calendar.days[0].entries[0].tag, "레시피 사용");
  // 칸에는 요리로 다 쓴 두부만 그리고 조금만 쓴 양파는 그리지 않는다 (시안 v7의 16일). 버린 재료는 흐리게
  assert.deepEqual(
    day16.objects.map(({ photo, discarded, size }) => [photo, discarded, size]),
    [
      ["/ingredients/tofu.webp", false, 36],
      ["/ingredients/enoki.webp", true, 28],
    ],
  );
  // 다 쓴 재료가 없는 요리만 있는 날은 점만 찍히고 그림은 없다
  assert.deepEqual(calendar.days[0].kinds, ["cooked"]);
  assert.deepEqual(calendar.days[0].objects, []);

  const day2 = calendar.days[1];
  assert.deepEqual(day2.kinds, ["eaten"]);
  assert.equal(day2.label, "12월 2일 수요일, 직접 소비 달걀, 멸치");
  assert.deepEqual(day2.objects.map((item) => item.size), [36, 28]);

  const day4 = calendar.days[3];
  assert.deepEqual(day4.entries, []);
  assert.deepEqual(day4.objects, []);
  assert.equal(day4.label, "12월 4일 금요일, 기록 없음");

  const day20 = calendar.days[19];
  assert.equal(day20.isFuture, true);
  assert.equal(day20.label, "12월 20일 일요일");
});

test("칸에는 그림을 3개까지만, 같은 재료는 한 번, 사진이 없는 재료는 건너뛴다. 날짜 카드에는 전부 나온다", () => {
  const records = {
    finished: [
      finished("2026-12-05", "감자", 6),
      finished("2026-12-05", "감자", 6),
      finished("2026-12-05", "미등록재료", 99),
      finished("2026-12-05", "당근", 7),
      finished("2026-12-05", "무", 8),
      finished("2026-12-05", "토마토", 9),
    ],
    cooked: [],
  };
  const day5 = buildCalendarMonth("2026-12", records, TODAY).days[4];
  assert.equal(CELL_OBJECT_LIMIT, 3);
  assert.deepEqual(
    day5.objects.map((item) => item.photo),
    ["/ingredients/potato.webp", "/ingredients/carrot.webp", "/ingredients/radish.webp"],
  );
  assert.equal(day5.entries.length, 6);
  assert.deepEqual(day5.entries[2], { kind: "eaten", name: "미등록재료", photo: null });
});

test("재료를 많이 다 쓴 요리가 있어도 그날 있는 종류마다 그림 하나씩은 칸에 들어간다", () => {
  const ingredients = [[18, "애호박"], [3, "두부"], [6, "감자"], [1, "양파"]];
  const usedUp = ingredients.map(([id, name]) => finished("2026-12-16", name, id, { byCooking: true }));
  const discarded = finished("2026-12-16", "팽이버섯", 4, { status: "discarded", expiresAt: "2026-12-15" });
  const records = {
    finished: [...usedUp, finished("2026-12-16", "달걀", 2), discarded],
    cooked: [cooked("2026-12-16", "두부 된장찌개", ingredients, { usedUp: 4 })],
  };
  const objects = buildCalendarMonth("2026-12", records, TODAY).days[15].objects;
  // 요리 하나, 먹음 하나, 버림 하나. 순서는 요리 → 먹음 → 버림이라 요리 재료가 가장 크다
  assert.deepEqual(
    objects.map(({ photo, discarded, size }) => [photo, discarded, size]),
    [
      ["/ingredients/zucchini.webp", false, 38],
      ["/ingredients/egg.webp", false, 24],
      ["/ingredients/enoki.webp", true, 22],
    ],
  );

  // 버린 재료만 하나 더 있으면, 남는 자리는 요리로 다 쓴 재료로 채운다
  const twoKinds = buildCalendarMonth(
    "2026-12",
    { finished: [...usedUp, discarded], cooked: records.cooked },
    TODAY,
  ).days[15].objects;
  assert.deepEqual(
    twoKinds.map(({ photo }) => photo),
    ["/ingredients/zucchini.webp", "/ingredients/tofu.webp", "/ingredients/enoki.webp"],
  );
});

test("같은 날 같은 재료를 요리로 다 쓰고 버리기도 하면 색 그림과 회색 그림이 둘 다 들어간다", () => {
  const records = {
    finished: [
      finished("2026-12-16", "두부", 3, { byCooking: true }),
      finished("2026-12-16", "두부", 3, { status: "discarded", expiresAt: "2026-12-15" }),
    ],
    cooked: [cooked("2026-12-16", "두부 된장찌개", [[3, "두부"]], { usedUp: 1 })],
  };
  const objects = buildCalendarMonth("2026-12", records, TODAY).days[15].objects;
  assert.deepEqual(
    objects.map(({ key, photo, discarded }) => [key, photo, discarded]),
    [
      ["used:3", "/ingredients/tofu.webp", false],
      ["discarded:3", "/ingredients/tofu.webp", true],
    ],
  );
});

test("그림 기울기는 날짜와 재료로 정해져서 다시 만들어도 같고, ±30도 안이다", () => {
  const records = { finished: [finished("2026-12-05", "감자", 6), finished("2026-12-06", "감자", 6)], cooked: [] };
  const first = buildCalendarMonth("2026-12", records, TODAY);
  const again = buildCalendarMonth("2026-12", records, TODAY);
  assert.equal(first.days[4].objects[0].rotate, again.days[4].objects[0].rotate);
  for (const day of first.days) for (const item of day.objects) assert.ok(Math.abs(item.rotate) <= 30);
});

test("버린 재료의 남은 날은 버린 날 기준이고, 소비기한을 모르면 쓰지 않는다", () => {
  const records = {
    finished: [
      finished("2026-12-10", "대파", 5, { status: "discarded", expiresAt: "2026-12-10" }),
      finished("2026-12-10", "고추", 13, { status: "discarded", expiresAt: "2026-12-12" }),
      finished("2026-12-10", "상추", 14, { status: "discarded" }),
    ],
    cooked: [],
  };
  const notes = buildCalendarMonth("2026-12", records, TODAY).days[9].entries.map((entry) => entry.note);
  assert.deepEqual(notes, ["오늘까지", "2일 남음", null]);
});

test("레시피가 없어진 요리는 쓴 재료로 부르고, 재료도 없으면 레시피라고 부른다", () => {
  const records = {
    finished: [],
    cooked: [
      cooked("2026-12-08", null, [[1, "양파"], [3, "두부"]]),
      cooked("2026-12-08", null, []),
      cooked("2026-12-08", "달걀말이", []),
    ],
  };
  const day8 = buildCalendarMonth("2026-12", records, TODAY).days[7];
  assert.equal(day8.label, "12월 8일 화요일, 레시피 사용 양파 두부, 레시피, 달걀말이");
  // 이름이 이미 재료면 아래 줄에 재료를 또 쓰지 않는다
  assert.deepEqual(
    day8.entries.map(({ name, ingredients }) => [name, ingredients]),
    [
      ["양파 · 두부", null],
      ["레시피", null],
      ["달걀말이", null],
    ],
  );
});

test("처음 펼칠 날: 이번 달은 오늘, 지난 달은 기록이 있는 마지막 날, 없으면 그달 마지막 날", () => {
  const empty = { finished: [], cooked: [] };
  assert.equal(defaultSelectedDay(buildCalendarMonth("2026-12", empty, TODAY), TODAY), TODAY);
  const november = { finished: [finished("2026-11-03", "감자", 6), finished("2026-11-21", "무", 8)], cooked: [] };
  assert.equal(defaultSelectedDay(buildCalendarMonth("2026-11", november, TODAY), TODAY), "2026-11-21");
  assert.equal(defaultSelectedDay(buildCalendarMonth("2026-10", empty, TODAY), TODAY), "2026-10-31");
});

test("냉털 성공은 이번 달에 다 먹거나 요리로 다 쓴 재고 수이고, 그림은 최근 것부터 2개", () => {
  const records = {
    finished: [
      finished("2026-11-30", "감자", 6), // 지난 달
      finished("2026-12-02", "달걀", 2),
      finished("2026-12-03", "미등록재료", 99),
      finished("2026-12-07", "대파", 5, { status: "discarded" }),
      finished("2026-12-09", "시금치", 15),
      finished("2026-12-16", "두부", 3, { byCooking: true }),
      finished("2026-12-16", "두부", 3, { byCooking: true }),
    ],
    cooked: [],
  };
  assert.deepEqual(summarizeSaved(records, "2026-12"), {
    count: 5,
    photos: ["/ingredients/tofu.webp", "/ingredients/spinach.webp"],
  });
  assert.deepEqual(summarizeSaved({ finished: [], cooked: [] }, "2026-12"), { count: 0, photos: [] });
});
