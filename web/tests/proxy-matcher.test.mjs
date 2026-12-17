import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import { fileURLToPath } from "node:url";

// 로그인 검사(proxy.ts)를 거치는 주소와 거치지 않는 주소 (NOTI-2).
// 서비스 워커나 manifest가 로그인 화면으로 돌려보내져도 화면에는 오류가 안 보이고, 설치와 알림만 조용히 안 된다.
// 주소가 걸리는지는 Next.js가 실제로 쓰는 함수로 확인한다.
const { unstable_doesMiddlewareMatch } = createRequire(import.meta.url)(
  "next/experimental/testing/server",
);

const proxyPath = path.join(path.dirname(fileURLToPath(import.meta.url)), "../src/proxy.ts");
const js = ts.transpileModule(fs.readFileSync(proxyPath, "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const mod = { exports: {} };
// 주소 목록(config)만 본다. proxy.ts가 불러오는 파일은 쓰지 않으니 빈 것으로 둔다
new Function("module", "exports", "require", js)(mod, mod.exports, () => ({}));

const isChecked = (url) => unstable_doesMiddlewareMatch({ config: mod.exports.config, url });

test("로그인 전에도 받아야 하는 파일은 검사하지 않는다", () => {
  const urls = [
    "/sw.js",
    "/manifest.webmanifest",
    "/icons/icon-192.png",
    "/icons/icon-512.png",
    "/icons/icon-maskable-512.png",
    "/icons/apple-icon.png",
    "/favicon.ico",
  ];
  for (const url of urls) assert.equal(isChecked(url), false, url);
});

test("화면과 API는 그대로 검사한다", () => {
  const urls = ["/", "/login", "/fridge", "/my", "/api/recognitions", "/sw", "/sw.js/fridge", "/other.js"];
  for (const url of urls) assert.equal(isChecked(url), true, url);
});
