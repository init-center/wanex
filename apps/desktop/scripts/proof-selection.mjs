#!/usr/bin/env node
import { randomUUID } from 'node:crypto'
import { mkdtemp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { materializeInstalledDesktop, removeDesktopProofRoot } from './proof.mjs'
import { distributionRoot, packageOutputDir, packagedExecutable, packageRoot } from './build.mjs'
import { listenSelectionFixture, selectableModelIds } from '../acceptance/selection/fixture.mjs'

// Never builds, edits a real profile or runs concurrently with the original proof.
const exec = promisify(execFile)
const original = JSON.parse(await readFile(join(distributionRoot, 'desktop-report.json'), 'utf8'))
if (original.kind !== 'wanex.desktop.proof-receipt' || original.ok !== true ||
    original.host?.platform !== process.platform || original.host?.arch !== process.arch) {
  throw new Error('Run the original installed Desktop proof successfully first')
}
const root = await mkdtemp(join(tmpdir(), 'wanex-selection-desktop-'))
const output = process.env.WANEX_SELECTION_OUTPUT ?? join(root, 'evidence')
const userData = join(root, 'user-data')
const credential = `isolated-selection-${randomUUID()}`
const fixture = await listenSelectionFixture(credential)
let accepted = false
try {
  await mkdir(output, { recursive: true })
  const packages = await readdir(packageOutputDir, { withFileTypes: true })
  const source = packages.find(entry => entry.isDirectory() && entry.name.endsWith(`-${process.platform}-${process.arch}`))
  if (!source) throw new Error('Run the original packaged Desktop proof first')
  const installed = await materializeInstalledDesktop({ sourcePackageDir: join(packageOutputDir, source.name), installationRoot: join(root, 'installed') })
  const environment = { ...process.env }
  for (const key of Object.keys(environment)) if (key.startsWith('WANEX_DESKTOP_PROOF_') || key.startsWith('WANEX_DESKTOP_E2E_') || key === 'ELECTRON_RUN_AS_NODE' || key === 'WANEX_SYSTEM_SERVICE_BINARY') delete environment[key]
  const result = await exec('pnpm', ['exec', 'playwright', 'test', '--config', 'acceptance/selection.config.mjs'], {
    cwd: packageRoot, maxBuffer: 4 * 1024 * 1024,
    env: { ...environment,
      WANEX_DESKTOP_SELECTION_USER_DATA: userData,
      WANEX_DESKTOP_SELECTION_PROFILE_ID: 'selection-proof',
      WANEX_DESKTOP_SELECTION_CREDENTIAL: credential,
      WANEX_DESKTOP_SELECTION_PROVIDER_URL: fixture.baseUrl,
      WANEX_DESKTOP_SELECTION_SCREENSHOTS: output,
      WANEX_DESKTOP_E2E_EXECUTABLE: packagedExecutable(installed.packageDir),
      WANEX_DESKTOP_E2E_OUTPUT: join(output, 'playwright'),
    },
  })
  process.stdout.write(result.stdout)
  process.stderr.write(result.stderr)
  fixture.assertAccepted()
  const commands = process.platform === 'win32'
    ? (await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Get-CimInstance Win32_Process | Select-Object -ExpandProperty CommandLine'])).stdout
    : (await exec('ps', ['-ax', '-o', 'command='])).stdout
  if (commands.includes(userData)) throw new Error('Selection proof left an owned Desktop process')
  const receipt = { kind: 'wanex.desktop.selection-proof', ok: true, platform: process.platform, arch: process.arch,
    installed: true, modelId: selectableModelIds[0], languages: ['en', 'zh-CN'],
    providerRequests: fixture.requests, inferenceRequests: 0, noOwnedProcess: true,
    explicitDiscovery: true, selectedWithoutManualEntry: true, persistedSelection: true, persistedChinese: true,
    canonicalProviderRemoved: true, credentialCleanupPending: false }
  await writeFile(join(output, 'receipt.json'), `${JSON.stringify(receipt, null, 2)}\n`)
  process.stdout.write(`${JSON.stringify(receipt, null, 2)}\n`)
  accepted = true
} catch (error) {
  // Playwright diagnostics may contain typed input. Keep the isolated token out of logs.
  const redact = value => value.replaceAll(credential, '[fixture credential]')
  if (typeof error.stdout === 'string') process.stdout.write(redact(error.stdout))
  if (typeof error.stderr === 'string') process.stderr.write(redact(error.stderr))
  process.stderr.write(`Selection Desktop evidence preserved at ${root}\n`)
  throw new Error('Installed selection proof failed; inspect preserved evidence')
} finally {
  await fixture.close()
  if (accepted && output !== join(root, 'evidence')) await removeDesktopProofRoot(root)
}
