import assert from "node:assert/strict";
import { timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import { fileURLToPath } from "node:url";

const src = path.join(path.dirname(fileURLToPath(import.meta.url)), "../src");
const transpile = (file) => ts.transpileModule(fs.readFileSync(path.join(src, file), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const js = transpile("app/api/notifications/send/route.ts");
const uuid = { exports: {} };
new Function("module", "exports", transpile("lib/uuid.ts"))(uuid, uuid.exports);
const recipesPath = { exports: {} };
new Function("module", "exports", "require", transpile("lib/recipes-path.ts"))(
  recipesPath, recipesPath.exports, () => uuid.exports);

function route({ due = [], devices = [], send = async () => "sent", onDelete = () => {},
  subscriptionsForUser = async () => ({ data: devices, error: null }),
  claim = async () => ({ error: null }), onRecord = () => {}, onRelease = () => {},
  today = () => "2026-12-20",
  events = [], eventError = null, uuids = ["00000000-0000-4000-8000-000000000001"] } = {}) {
  const mod = { exports: {} };
  let next = 0;
  const mocks = {
    "@/lib/notifications/query": { getDueNotifications: async () => due },
    "@/lib/expiry": { getTodayKST: today },
    "@/lib/push/send": { sendPush: send },
    "@/lib/recipes-path": recipesPath.exports,
    "node:crypto": { timingSafeEqual, randomUUID: () => uuids[next++ % uuids.length] },
    "@/lib/supabase/fetch-all-rows": { fetchAllRows: async (page) => {
      const query = page(0, 999);
      return subscriptionsForUser(query.userId);
    } },
    "@/lib/supabase/admin": { createAdminClient: () => ({
      from: (table) => table === "event_logs" ? {
        insert: async (row) => { events.push(row); return { error: eventError }; },
      } : ({
        insert: claim,
        update: (values) => ({ eq: () => ({ or: async () => {
          onRecord(values.last_notified_on);
          return { error: null };
        } }) }),
        select: () => {
          let userId;
          const query = {
            eq: (_column, value) => { userId = value; return query; },
            order: () => query,
            range: () => ({ userId }),
          };
          return query;
        },
        delete: () => ({ eq: () => ({ eq: async (_column, date) => {
          if (table === "notification_delivery_claims") onRelease(date);
          else onDelete();
          return { error: null };
        } }) }),
      }),
    }) },
  };
  new Function("module", "exports", "require", js)(mod, mod.exports, (name) => mocks[name]);
  return mod.exports.POST;
}

test("비밀 값이 없거나 틀리면 발송하지 않고 401을 돌려준다", async () => {
  const before = process.env.CRON_SECRET;
  try {
    delete process.env.CRON_SECRET;
    const post = route();
    assert.equal((await post(new Request("http://localhost/api/notifications/send"))).status, 401);
    process.env.CRON_SECRET = "test-secret";
    assert.equal((await post(new Request("http://localhost/api/notifications/send"))).status, 401);
    assert.equal((await post(new Request("http://localhost/api/notifications/send", {
      headers: { "X-Cron-Secret": "test-secre" },
    }))).status, 401);
    assert.equal((await post(new Request("http://localhost/api/notifications/send", {
      headers: { "X-Cron-Secret": "test-secret-extra" },
    }))).status, 401);
  } finally {
    if (before === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = before;
  }
});

test("한 사용자의 조회가 실패해도 다른 사용자 발송을 끝낸 뒤 응답한다", async () => {
  const before = process.env.CRON_SECRET;
  process.env.CRON_SECRET = "test-secret";
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  const originalError = console.error;
  const logs = [];
  console.error = (...parts) => logs.push(parts.join(" "));
  try {
    const post = route({
      due: ["user-a", "user-b"].map((userId) => ({
        userId, payload: { title: "", body: "", url: "/recipes" },
      })),
      subscriptionsForUser: async (userId) => userId === "user-a"
        ? { data: null, error: new Error("user-a private detail") }
        : { data: [{ id: 2 }], error: null },
      send: async () => { await held; return "sent"; },
    });
    let finished = false;
    const response = post(new Request("http://localhost/api/notifications/send", {
      method: "POST", headers: { "X-Cron-Secret": "test-secret" },
    })).then((value) => { finished = true; return value; });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(finished, false);
    release();
    assert.deepEqual(await (await response).json(), { sent: 1, removed: 0, failed: 1 });
    assert.equal(logs.length, 1);
    assert.ok(!logs[0].includes("user-a"));
  } finally {
    release?.();
    console.error = originalError;
    if (before === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = before;
  }
});

test("모든 구독에 보내고 gone만 지운 뒤 개수만 돌려준다", async () => {
  const before = process.env.CRON_SECRET;
  process.env.CRON_SECRET = "test-secret";
  const called = [];
  const deleted = [];
  const recorded = [];
  const payload = { title: "알림", body: "내용", url: "/recipes?from=notification" };
  const message = { ...payload, url: "/recipes?from=notification&nid=00000000-0000-4000-8000-000000000001" };
  try {
    const post = route({
      due: [{ userId: "user-1", payload }],
      devices: [
        { id: 1, endpoint: "one" },
        { id: 2, endpoint: "two" },
        { id: 3, endpoint: "three" },
      ],
      send: async (device, message) => {
        called.push([device.id, message]);
        return device.id === 1 ? "sent" : device.id === 2 ? "gone" : "failed";
      },
      onDelete: () => deleted.push(2),
      onRecord: () => recorded.push("2026-12-20"),
    });
    const response = await post(new Request("http://localhost/api/notifications/send", {
      method: "POST", headers: { "X-Cron-Secret": "test-secret" },
    }));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { sent: 1, removed: 1, failed: 1 });
    assert.deepEqual(called, [[1, message], [2, message], [3, message]]);
    assert.deepEqual(deleted, [2]);
    assert.deepEqual(recorded, ["2026-12-20"]);
  } finally {
    if (before === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = before;
  }
});

test("같은 한국 날짜의 동시 실행과 알림 시각 변경에도 한 번만 발송한다", async () => {
  const before = process.env.CRON_SECRET;
  process.env.CRON_SECRET = "test-secret";
  const claimed = new Set();
  let sent = 0;
  let recorded = 0;
  let today = "2026-12-20";
  try {
    const post = route({
      due: [{ userId: "user-1", payload: { title: "", body: "", url: "/recipes" } }],
      devices: [{ id: 1 }],
      claim: async ({ user_id, notification_date }) => {
        const key = `${user_id}:${notification_date}`;
        if (claimed.has(key)) return { error: { code: "23505" } };
        claimed.add(key);
        return { error: null };
      },
      send: async () => { sent++; return "sent"; },
      onRecord: () => { recorded++; },
      today: () => today,
    });
    const request = () => new Request("http://localhost/api/notifications/send", {
      method: "POST", headers: { "X-Cron-Secret": "test-secret" },
    });
    await Promise.all([post(request()), post(request())]);
    await post(request());
    assert.equal(sent, 1);
    assert.equal(recorded, 1);
    today = "2026-12-21";
    await post(request());
    assert.equal(sent, 2);
    assert.equal(recorded, 2);
  } finally {
    if (before === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = before;
  }
});

test("대상 조회 중 한국 날짜가 바뀌면 이전 날짜 알림을 보내거나 선점하지 않는다", async () => {
  const before = process.env.CRON_SECRET;
  process.env.CRON_SECRET = "test-secret";
  let dateReads = 0;
  let claimed = 0;
  let sent = 0;
  try {
    const post = route({
      due: [{ userId: "user-1", payload: { title: "", body: "", url: "/recipes" } }],
      devices: [{ id: 1 }],
      today: () => ++dateReads === 1 ? "2026-12-20" : "2026-12-21",
      claim: async () => { claimed++; return { error: null }; },
      send: async () => { sent++; return "sent"; },
    });
    await post(new Request("http://localhost/api/notifications/send", {
      method: "POST", headers: { "X-Cron-Secret": "test-secret" },
    }));
    assert.equal(claimed, 0);
    assert.equal(sent, 0);
  } finally {
    if (before === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = before;
  }
});

test("선점 중 날짜가 바뀌면 선점을 풀고 발송하지 않는다", async () => {
  const before = process.env.CRON_SECRET;
  process.env.CRON_SECRET = "test-secret";
  let dateReads = 0;
  let released = 0;
  let sent = 0;
  try {
    const post = route({
      due: [{ userId: "user-1", payload: { title: "", body: "", url: "/recipes" } }],
      devices: [{ id: 1 }],
      // 1: 시작, 2: 구독 조회 뒤, 3: 선점 뒤. 세 번째 읽기에서 날짜가 바뀐다
      today: () => ++dateReads < 3 ? "2026-12-20" : "2026-12-21",
      onRelease: () => { released++; },
      send: async () => { sent++; return "sent"; },
    });
    await post(new Request("http://localhost/api/notifications/send", {
      method: "POST", headers: { "X-Cron-Secret": "test-secret" },
    }));
    assert.equal(released, 1);
    assert.equal(sent, 0);
  } finally {
    if (before === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = before;
  }
});

test("푸시 응답이 자정을 넘겨도 시작 날짜를 기록하고 다음 날 다시 보낸다", async () => {
  const before = process.env.CRON_SECRET;
  process.env.CRON_SECRET = "test-secret";
  let today = "2026-12-20";
  const claimed = new Set();
  const recorded = [];
  let sent = 0;
  try {
    const post = route({
      due: [{ userId: "user-1", payload: { title: "", body: "", url: "/recipes" } }],
      devices: [{ id: 1 }],
      today: () => today,
      claim: async ({ user_id, notification_date }) => {
        const key = `${user_id}:${notification_date}`;
        if (claimed.has(key)) return { error: { code: "23505" } };
        claimed.add(key);
        return { error: null };
      },
      send: async () => { sent++; today = "2026-12-21"; return "sent"; },
      onRecord: (date) => recorded.push(date),
    });
    const request = () => new Request("http://localhost/api/notifications/send", {
      method: "POST", headers: { "X-Cron-Secret": "test-secret" },
    });
    await post(request());
    await post(request());
    assert.equal(sent, 2);
    assert.deepEqual(recorded, ["2026-12-20", "2026-12-21"]);
    assert.ok(claimed.has("user-1:2026-12-20"));
    assert.ok(claimed.has("user-1:2026-12-21"));
  } finally {
    if (before === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = before;
  }
});

test("전달 여부가 불분명한 실패에는 선점을 유지해 당일 중복을 막는다", async () => {
  const before = process.env.CRON_SECRET;
  process.env.CRON_SECRET = "test-secret";
  let released = 0;
  let recorded = 0;
  let claimed = false;
  let attempted = 0;
  const events = [];
  try {
    const post = route({
      due: [{ userId: "user-1", payload: { title: "", body: "", url: "/recipes" } }],
      devices: [{ id: 1 }],
      claim: async () => {
        if (claimed) return { error: { code: "23505" } };
        claimed = true;
        return { error: null };
      },
      send: async () => { attempted++; return "uncertain"; },
      onRelease: () => { released++; },
      onRecord: () => { recorded++; },
      events,
    });
    const request = () => new Request("http://localhost/api/notifications/send", {
      method: "POST", headers: { "X-Cron-Secret": "test-secret" },
    });
    await post(request());
    await post(request());
    assert.equal(released, 0);
    assert.equal(recorded, 0);
    assert.equal(attempted, 1);
    assert.deepEqual(events, []);
  } finally {
    if (before === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = before;
  }
});

test("확실한 실패에는 선점을 풀어 같은 시각 재실행에서 보낸다", async () => {
  const before = process.env.CRON_SECRET;
  process.env.CRON_SECRET = "test-secret";
  const claimed = new Set();
  let attempted = 0;
  try {
    const post = route({
      due: [{ userId: "user-1", payload: { title: "", body: "", url: "/recipes" } }],
      devices: [{ id: 1 }],
      claim: async ({ notification_date }) => {
        if (claimed.has(notification_date)) return { error: { code: "23505" } };
        claimed.add(notification_date);
        return { error: null };
      },
      onRelease: (date) => claimed.delete(date),
      send: async () => { attempted++; return "failed"; },
    });
    const request = () => new Request("http://localhost/api/notifications/send", {
      method: "POST", headers: { "X-Cron-Secret": "test-secret" },
    });
    await post(request());
    await post(request());
    assert.equal(attempted, 2);
    assert.equal(claimed.size, 0);
  } finally {
    if (before === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = before;
  }
});

test("전송할 기기가 없으면 선점을 풀어 재시도할 수 있게 한다", async () => {
  const before = process.env.CRON_SECRET;
  process.env.CRON_SECRET = "test-secret";
  let released = 0;
  try {
    const post = route({
      due: [{ userId: "user-1", payload: { title: "", body: "", url: "/recipes" } }],
      devices: [],
      onRelease: () => { released++; },
    });
    await post(new Request("http://localhost/api/notifications/send", {
      method: "POST", headers: { "X-Cron-Secret": "test-secret" },
    }));
    assert.equal(released, 1);
  } finally {
    if (before === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = before;
  }
});

test("한 기기의 발송이 끝나기를 기다리지 않고 다른 기기에도 보낸다", async () => {
  const before = process.env.CRON_SECRET;
  process.env.CRON_SECRET = "test-secret";
  const started = [];
  let recorded = 0;
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  try {
    const post = route({
      due: [{ userId: "user-1", payload: { title: "", body: "", url: "/recipes" } }],
      devices: [{ id: 1 }, { id: 2 }],
      send: async (device) => {
        started.push(device.id);
        if (device.id === 1) await held;
        return "sent";
      },
      onRecord: () => { recorded++; },
    });
    const response = post(new Request("http://localhost/api/notifications/send", {
      method: "POST", headers: { "X-Cron-Secret": "test-secret" },
    }));
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(started, [1, 2]);
    assert.equal(recorded, 1);
    release();
    assert.deepEqual(await (await response).json(), { sent: 2, removed: 0, failed: 0 });
    assert.equal(recorded, 1);
  } finally {
    release?.();
    if (before === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = before;
  }
});

test("한 기기에라도 보낸 알림만 번호와 식재료 수를 행동 기록에 남긴다", async () => {
  const before = process.env.CRON_SECRET;
  process.env.CRON_SECRET = "test-secret";
  const events = [];
  const urls = [];
  try {
    const post = route({
      due: [
        { userId: "user-a", itemCount: 3, payload: { title: "", body: "", url: "/recipes?ingredients=1,2,3&from=notification" } },
        { userId: "user-b", itemCount: 1, payload: { title: "", body: "", url: "/recipes?ingredients=4&from=notification" } },
      ],
      subscriptionsForUser: async (userId) => ({ data: [{ id: userId === "user-a" ? 1 : 2 }], error: null }),
      send: async (device, message) => { urls.push(message.url); return device.id === 1 ? "sent" : "failed"; },
      events,
      uuids: ["00000000-0000-4000-8000-00000000000a", "00000000-0000-4000-8000-00000000000b"],
    });
    const response = await post(new Request("http://localhost/api/notifications/send", {
      method: "POST", headers: { "X-Cron-Secret": "test-secret" },
    }));
    assert.deepEqual(await response.json(), { sent: 1, removed: 0, failed: 1 });
    assert.deepEqual(urls.sort(), [
      "/recipes?ingredients=1,2,3&from=notification&nid=00000000-0000-4000-8000-00000000000a",
      "/recipes?ingredients=4&from=notification&nid=00000000-0000-4000-8000-00000000000b",
    ]);
    assert.deepEqual(events, [{
      user_id: "user-a",
      event_name: "notification_sent",
      properties: { notification_id: "00000000-0000-4000-8000-00000000000a", item_count: 3 },
    }]);
  } finally {
    if (before === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = before;
  }
});

test("발송 기록이 실패해도 발송 결과는 그대로 돌려준다", async (t) => {
  const before = process.env.CRON_SECRET;
  process.env.CRON_SECRET = "test-secret";
  const logs = [];
  t.mock.method(console, "error", (...parts) => logs.push(parts.join(" ")));
  try {
    const post = route({
      due: [{ userId: "user-a", itemCount: 1, payload: { title: "", body: "", url: "/recipes" } }],
      devices: [{ id: 1 }],
      eventError: { code: "XX000" },
    });
    const response = await post(new Request("http://localhost/api/notifications/send", {
      method: "POST", headers: { "X-Cron-Secret": "test-secret" },
    }));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { sent: 1, removed: 0, failed: 0 });
    assert.deepEqual(logs, ["알림 발송: 발송 기록 실패 XX000"]);
  } finally {
    if (before === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = before;
  }
});

test("같은 날 다시 실행돼 선점에 막히면 보내지 않고 발송 기록도 하나만 남긴다", async () => {
  const before = process.env.CRON_SECRET;
  process.env.CRON_SECRET = "test-secret";
  const claimed = new Set();
  const events = [];
  const urls = [];
  try {
    const post = route({
      due: [{ userId: "user-a", itemCount: 2, payload: { title: "", body: "", url: "/recipes?from=notification" } }],
      devices: [{ id: 1 }],
      claim: async ({ user_id, notification_date }) => {
        const key = `${user_id}:${notification_date}`;
        if (claimed.has(key)) return { error: { code: "23505" } };
        claimed.add(key);
        return { error: null };
      },
      send: async (_device, message) => { urls.push(message.url); return "sent"; },
      events,
      uuids: ["00000000-0000-4000-8000-00000000000a", "00000000-0000-4000-8000-00000000000b"],
    });
    const request = () => new Request("http://localhost/api/notifications/send", {
      method: "POST", headers: { "X-Cron-Secret": "test-secret" },
    });
    await post(request());
    assert.deepEqual(await (await post(request())).json(), { sent: 0, removed: 0, failed: 0 });
    assert.deepEqual(urls, ["/recipes?from=notification&nid=00000000-0000-4000-8000-00000000000a"]);
    assert.deepEqual(events, [{
      user_id: "user-a",
      event_name: "notification_sent",
      properties: { notification_id: "00000000-0000-4000-8000-00000000000a", item_count: 2 },
    }]);
  } finally {
    if (before === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = before;
  }
});
