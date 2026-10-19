#!/usr/bin/env node
import { createServer } from 'node:http'
import { mkdtemp, mkdir, readdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { materializeInstalledDesktop, removeDesktopProofRoot } from './proof.mjs'
import { packageOutputDir, packagedExecutable, packageRoot } from './build.mjs'

// Run after the unchanged installed proof. Never builds or touches a user's profile.
const exec = promisify(execFile)
const root = await mkdtemp(join(tmpdir(), 'wanex-bilingual-desktop-'))
const output = process.env.WANEX_BILINGUAL_OUTPUT ?? join(root, 'evidence')
const userData = join(root, 'user-data')
let requests = 0
const fixture = createServer((_request, response) => {
  requests++
  response.writeHead(503).end('This language proof must not invoke a Provider')
})
await new Promise(resolve => fixture.listen(0, '127.0.0.1', resolve))
let accepted = false
try {
  await mkdir(output, { recursive: true })
  const packages = await readdir(packageOutputDir, { withFileTypes: true })
  const source = packages.find(entry => entry.isDirectory() && entry.name.endsWith(`-${process.platform}-${process.arch}`))
  if (!source) throw new Error('Run the original packaged Desktop proof first')
  const installed = await materializeInstalledDesktop({ sourcePackageDir: join(packageOutputDir, source.name), installationRoot: join(root, 'installed') })
  const environment = { ...process.env }
  for (const key of Object.keys(environment)) if (key.startsWith('WANEX_DESKTOP_PROOF_') || key.startsWith('WANEX_DESKTOP_E2E_') || key === 'ELECTRON_RUN_AS_NODE' || key === 'WANEX_SYSTEM_SERVICE_BINARY') delete environment[key]
  const address = fixture.address()
  const result = await exec('pnpm', ['exec', 'playwright', 'test', '--config', 'acceptance/bilingual.config.mjs'], {
    cwd: packageRoot, maxBuffer: 4 * 1024 * 1024,
    env: { ...environment,
      WANEX_DESKTOP_BILINGUAL_USER_DATA: userData,
      WANEX_DESKTOP_BILINGUAL_PROFILE_ID: 'bilingual-proof',
      WANEX_DESKTOP_E2E_EXECUTABLE: packagedExecutable(installed.packageDir),
      WANEX_DESKTOP_E2E_OUTPUT: join(output, 'playwright'),
      WANEX_DESKTOP_BILINGUAL_SCREENSHOTS: output,
      WANEX_DESKTOP_BILINGUAL_PROVIDER_URL: `http://127.0.0.1:${address.port}/v1`,
    },
  })
  process.stdout.write(result.stdout)
  process.stderr.write(result.stderr)
  if (requests !== 0) throw new Error(`Language switching invoked a Provider ${requests} times`)
  const commands = process.platform === 'win32'
    ? (await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Get-CimInstance Win32_Process | Select-Object -ExpandProperty CommandLine'])).stdout
    : (await exec('ps', ['-ax', '-o', 'command='])).stdout
  if (commands.includes(userData)) throw new Error('Language proof left an owned Desktop process')
  const receipt = { kind: 'wanex.desktop.bilingual-proof', ok: true, platform: process.platform, arch: process.arch,
    installed: true, languages: ['en', 'zh-CN', 'system'], providerRequests: requests, noOwnedProcess: true,
    persistedChinese: true, nativeMenu: true, nativePickerLabels: true, renderer: true }
  await writeFile(join(output, 'receipt.json'), `${JSON.stringify(receipt, null, 2)}\n`)
  process.stdout.write(`${JSON.stringify(receipt, null, 2)}\n`)
  accepted = true
} catch (error) {
  if (typeof error.stdout === 'string') process.stdout.write(error.stdout)
  if (typeof error.stderr === 'string') process.stderr.write(error.stderr)
  process.stderr.write(`Bilingual Desktop evidence preserved at ${root}\n`)
  throw error
} finally {
  await new Promise(resolve => fixture.close(resolve))
  fixture.closeAllConnections()
  if (accepted && output !== join(root, 'evidence')) await removeDesktopProofRoot(root)
}
