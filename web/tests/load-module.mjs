import fs from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"
import { fileURLToPath } from "node:url"
import ts from "typescript"

const src = path.join(path.dirname(fileURLToPath(import.meta.url)), "../src")
const nodeRequire = createRequire(import.meta.url)

/** src 안의 ts 파일이나 .tsx를 붙인 화면 파일을 읽는다. "@/"로 부른 파일은 따라가며 읽고, mocks에 있으면 그것을 쓴다 */
export function createLoader(mocks = {}) {
  const cache = new Map()
  return function load(relativePath) {
    if (cache.has(relativePath)) return cache.get(relativePath).exports
    const file = relativePath.endsWith(".tsx") ? relativePath : `${relativePath}.ts`
    const source = fs.readFileSync(path.join(src, file), "utf8")
    const js = ts.transpileModule(source, {
      fileName: file,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    }).outputText
    const mod = { exports: {} }
    cache.set(relativePath, mod)
    new Function("module", "exports", "require", js)(mod, mod.exports, (name) => {
      if (name in mocks) return mocks[name]
      if (name === "server-only") return {}
      if (name.startsWith("@/")) return load(name.slice(2))
      return nodeRequire(name)
    })
    return mod.exports
  }
}
