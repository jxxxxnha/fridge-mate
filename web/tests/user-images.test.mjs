import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import { fileURLToPath } from "node:url";

// 탈퇴할 때 사진 지우기 (PRIV-4)
const srcDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "../src");

function loadModule(relativePath, mocks) {
  const source = fs.readFileSync(path.join(srcDir, `${relativePath}.ts`), "utf8");
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = { exports: {} };
  new Function("module", "exports", "require", js)(mod, mod.exports, (specifier) => {
    if (specifier in mocks) return mocks[specifier];
    throw new Error(`읽지 못하는 경로: ${specifier}`);
  });
  return mod.exports;
}

const BUCKET = "recognition-images";
const { deleteUserImages } = loadModule("lib/user-images", {
  "server-only": {},
  "@/lib/photo-path": { RECOGNITION_BUCKET: BUCKET },
});

const A = "aaaaaaaa-0000-0000-0000-000000000000";
const B = "bbbbbbbb-0000-0000-0000-000000000000";

const photos = (userId, n) =>
  Array.from({ length: n }, (_, i) => `${userId}/2026-12-19/${String(i).padStart(5, "0")}.jpg`);

/**
 * 사진 보관함과 user_image_paths 함수를 흉내 낸다.
 * maxRows: Supabase API가 한 번에 돌려주는 줄 수 (Max Rows)
 * removeWorks: false면 remove가 오류 없이 아무것도 지우지 않는다 (없는 경로를 건너뛰는 것과 같은 모양)
 */
function fakeAdmin(files, { maxRows = 1000, removeWorks = true, onList } = {}) {
  const stored = new Set(files);
  const calls = { list: 0, remove: 0 };
  return {
    stored,
    calls,
    rpc(name, args) {
      assert.equal(name, "user_image_paths");
      calls.list += 1;
      onList?.(calls.list, stored);
      const data = [...stored]
        .filter((p) => p.split("/")[0] === args.p_user_id)
        .sort()
        .slice(0, maxRows);
      return Promise.resolve({ data, error: null });
    },
    storage: {
      from(bucket) {
        assert.equal(bucket, BUCKET);
        return {
          remove(paths) {
            calls.remove += 1;
            assert.ok(paths.length <= 100, "한 번에 100개까지만 넘긴다");
            if (removeWorks) for (const p of paths) stored.delete(p);
            return Promise.resolve({ data: [], error: null });
          },
        };
      },
    },
  };
}

test("사진이 한 번에 받는 줄 수(1000)보다 많아도 다 지운다", async () => {
  const admin = fakeAdmin([...photos(A, 2500), ...photos(B, 3)]);
  const result = await deleteUserImages(admin, A);
  assert.deepEqual(result, { status: "deleted", count: 2500 });
  assert.equal([...admin.stored].filter((p) => p.startsWith(`${A}/`)).length, 0);
  assert.equal(admin.calls.list, 4, "1000·1000·500을 지우고 빈 목록을 확인한다");
});

test("다른 사용자의 사진은 그대로 둔다", async () => {
  const admin = fakeAdmin([...photos(A, 5), ...photos(B, 7)]);
  await deleteUserImages(admin, A);
  assert.deepEqual([...admin.stored].sort(), photos(B, 7));
});

test("사진이 없으면 지운 개수 0으로 끝난다", async () => {
  const admin = fakeAdmin(photos(B, 2));
  assert.deepEqual(await deleteUserImages(admin, A), { status: "deleted", count: 0 });
  assert.equal(admin.calls.remove, 0);
});

test("지우는 동안 새로 올라간 사진도 지운다", async () => {
  const late = `${A}/2026-12-19/late.jpg`;
  const admin = fakeAdmin(photos(A, 3), {
    onList: (n, stored) => {
      if (n === 2) stored.add(late);
    },
  });
  assert.deepEqual(await deleteUserImages(admin, A), { status: "deleted", count: 4 });
  assert.equal(admin.stored.has(late), false);
});

test("지웠는데 목록에 다시 나오면 실패로 돌려 계정을 지우지 않게 한다", async () => {
  const admin = fakeAdmin(photos(A, 3), { removeWorks: false });
  assert.deepEqual(await deleteUserImages(admin, A), { status: "failed" });
  assert.equal(admin.calls.list, 2, "같은 목록을 계속 되풀이하지 않는다");
});

test("목록이 1000줄로 잘려도 안 지워진 사진이 다음 목록에서 걸린다", async () => {
  // 맨 앞 사진 하나만 remove가 오류 없이 건너뛴다. 이름순이라 다음 목록 맨 앞에 다시 나온다
  const files = photos(A, 2500);
  const admin = fakeAdmin(files);
  const remove = admin.storage.from(BUCKET).remove;
  admin.storage.from = () => ({
    remove: (paths) => remove(paths.filter((p) => p !== files[0])),
  });
  assert.deepEqual(await deleteUserImages(admin, A), { status: "failed" });
  assert.equal(admin.calls.list, 2, "두 번째 목록에서 바로 멈춘다");
  assert.equal(admin.stored.has(files[0]), true);
});

test("누군가 계속 올려 목록이 비지 않으면 되풀이 상한(100번)에서 멈춘다", async () => {
  const admin = fakeAdmin(photos(A, 1), {
    onList: (n, stored) => stored.add(`${A}/2026-12-19/new-${String(n).padStart(4, "0")}.jpg`),
  });
  assert.deepEqual(await deleteUserImages(admin, A), { status: "failed" });
  assert.equal(admin.calls.list, 100);
});

test("목록을 못 받으면 실패", async () => {
  const admin = fakeAdmin(photos(A, 3));
  admin.rpc = () => Promise.resolve({ data: null, error: { code: "500", message: "x" } });
  assert.deepEqual(await deleteUserImages(admin, A), { status: "failed" });
});

test("지우기가 오류를 내면 실패", async () => {
  const admin = fakeAdmin(photos(A, 3));
  admin.storage.from = () => ({ remove: () => Promise.resolve({ data: null, error: { message: "x" } }) });
  assert.deepEqual(await deleteUserImages(admin, A), { status: "failed" });
});
