import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, expect, it } from "vitest"
import { browserLicenseNotices } from "./browser-license-notices.mjs"

const roots = []
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))) })

it("collects only bundled package notices, deduplicates and escapes the JS comment", async () => {
  const root = await mkdtemp(join(tmpdir(), "wanex-browser-licenses-"))
  roots.push(root)
  for (const name of ["a", "b", "unused"]) {
    const directory = join(root, "node_modules", name)
    await mkdir(join(directory, "dist"), { recursive: true })
    await writeFile(join(directory, "package.json"), JSON.stringify({ name, version: "1.0.0", license: "MIT" }))
    await writeFile(join(directory, "LICENSE"), `${name} Copyright\nLicense */ text`)
    await writeFile(join(directory, "NOTICE.txt"), `${name} notice`)
  }
  const inputs = { "node_modules/b/dist/index.js": {}, "node_modules/a/dist/index.js": {}, "node_modules/a/dist/extra.js": {}, "src/app.ts": {} }
  const notice = await browserLicenseNotices({ inputs }, root)
  expect(notice).toContain("a@1.0.0 (MIT)")
  expect(notice).toContain("b Copyright")
  expect(notice).toContain("a notice")
  expect(notice).toContain("License * / text")
  expect(notice).not.toContain("unused")
  expect(notice.indexOf("a@1.0.0")).toBeLessThan(notice.indexOf("b@1.0.0"))
  expect(notice.match(/a Copyright/g)).toHaveLength(1)
  expect(notice.match(/\*\//g)).toHaveLength(1)
  expect(await browserLicenseNotices({ inputs: Object.fromEntries(Object.entries(inputs).reverse()) }, root)).toBe(notice)
})
