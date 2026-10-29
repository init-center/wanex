#!/usr/bin/env node
import { createRequire } from "node:module"
import { spawn } from "node:child_process"
import { fileURLToPath } from "node:url"
import { mkdtemp, writeFile, rm, mkdir, readFile } from "node:fs/promises"
import { join } from "node:path"
import { resolvePackageBinary } from "./process-step.mjs"

const root = fileURLToPath(new URL("../", import.meta.url))
const { chromium, expect } = createRequire(join(root, "apps/desktop/package.json"))("@playwright/test")
const child = spawn(process.execPath, [resolvePackageBinary("vite-plus", "vpx"), "scripts/dev-renderer.ts"], {
  cwd: root, env: { ...process.env, WANEX_RENDERER_DEV_PORT: "0" }, stdio: ["ignore", "pipe", "pipe"],
})
const exited = new Promise(resolve => child.once("exit", (code, signal) => resolve({ code, signal })))
let errors = ""
child.stderr.on("data", data => { errors = (errors + data.toString()).slice(-65536) })
let browser
let directory
try {
  const origin = await waitForReady(child)
  const evidenceRoot = join(root, "target/renderer-dev-proof")
  await mkdir(evidenceRoot, { recursive: true })
  directory = await mkdtemp(join(evidenceRoot, "run-"))
  await writeFile(join(directory, "Counter.tsx"), component("before"))
  await writeFile(join(directory, "counter.module.css"), ".value { color: rgb(1,2,3); }")
  await writeFile(join(directory, "entry.tsx"), `import {createRoot} from 'react-dom/client'; import {Counter} from './Counter'; const root=document.createElement('div'); document.body.append(root); createRoot(root).render(<Counter/>);`)
  browser = await chromium.launch({ channel: "chrome" })
  const page = await browser.newPage()
  const pageErrors = []
  page.on("pageerror", error => pageErrors.push(error.message))
  await page.addInitScript(() => {
    window.devCsp = []
    document.addEventListener("securitypolicyviolation", event => window.devCsp.push(event.effectiveDirective))
  })
  await page.goto(origin)
  await expect(page.locator("[data-ui-assistant-shell]")).toBeVisible({ timeout: 10000 })
  await page.evaluate(async url => { await import(url) }, "/@fs" + join(directory, "entry.tsx"))
  const counter = page.locator("[data-dev-counter]")
  await expect(counter).toHaveText("before:0")
  await counter.click()
  await expect(counter).toHaveText("before:1")
  await writeFile(join(directory, "Counter.tsx"), component("after"))
  await expect(counter).toHaveText("after:1", { timeout: 10000 })
  await writeFile(join(directory, "counter.module.css"), ".value { color: rgb(4,5,6); } .updated { color: green; }")
  await expect(counter).toHaveCSS("color", "rgb(4, 5, 6)", { timeout: 10000 })
  await expect.poll(() => readFile(join(directory, "counter.module.d.css.ts"), "utf8")).toContain('readonly "updated": string')
  const violations = await page.evaluate(() => window.devCsp)
  if (pageErrors.length || violations.length) throw new Error(JSON.stringify({ pageErrors, violations }))
  await page.screenshot({ path: join(evidenceRoot, "screenshot.png") })
  console.log(JSON.stringify({ actualUI: true, reactStatePreserved: true, cssHMR: true, cssTypesUpdated: true, CSPViolations: violations.length, pageErrors: pageErrors.length }))
} finally {
  try { await browser?.close() }
  finally {
    try { if (directory) await rm(directory, { recursive: true, force: true }) }
    finally { await stop() }
  }
}

function component(label) {
  return `import {useState} from 'react'; import styles from './counter.module.css'; export function Counter(){const [count,setCount]=useState(0); return <button data-dev-counter className={styles.value} onClick={()=>setCount(count+1)}>${label}:{count}</button>}`
}

function waitForReady(process) {
  return new Promise((resolve, reject) => {
    let output = ""
    const timer = setTimeout(() => finish(new Error("Development server startup timed out")), 30000)
    const read = data => {
      output = (output + data.toString()).slice(-65536)
      const match = /Wanex renderer development: (http:\/\/127\.0\.0\.1:\d+\/)/.exec(output)
      if (match) finish(undefined, match[1])
    }
    const earlyExit = () => finish(new Error(`Development server exited before startup: ${errors}`))
    const finish = (error, url) => {
      clearTimeout(timer)
      process.stdout.off("data", read)
      process.off("exit", earlyExit)
      process.off("error", finish)
      if (error) reject(error)
      else resolve(url)
    }
    process.stdout.on("data", read)
    process.once("exit", earlyExit)
    process.once("error", finish)
  })
}

async function stop() {
  if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM")
  let timer
  try {
    const result = await Promise.race([exited, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("Development server did not close")), 5000)
    })])
    if (result.code !== 0) throw new Error("Development server shutdown failed")
  } finally { clearTimeout(timer) }
}
