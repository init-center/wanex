import { mkdtemp, rm, readFile, appendFile, symlink, chmod, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it, expect } from 'vite-plus/test';
import {
  resolveTerminalTarget,
  stageTerminalArtifact,
  verifyTerminalArtifact,
} from '../scripts/terminal-artifact.mjs';

const hostDesktopTarget =
  process.platform === 'darwin' || process.platform === 'win32'
    ? { platform: process.platform, arch: process.arch }
    : { platform: 'darwin', arch: 'arm64' };

it('stages an executable target-only PTY and detects tampering or redirected entries', async () => {
  const { platform, target } = resolveTerminalTarget(hostDesktopTarget);
  const directory = await mkdtemp(join(tmpdir(), 'wanex-terminal-'));
  try {
    const root = join(directory, 'terminal');
    const staged = await stageTerminalArtifact(root, hostDesktopTarget);
    const manifest = await verifyTerminalArtifact(root, hostDesktopTarget);
    expect(manifest.files).toEqual(staged.files);
    expect(staged.files.some(file => file.path === 'LICENSE')).toBe(true);
    expect(staged.files.some(file => file.path.endsWith('.node'))).toBe(true);
    expect(staged.files.every(file => !/(?:node_modules|test|\.map$|\.pdb$)/u.test(file.path))).toBe(true);
    expect(staged.files.filter(file => file.path.startsWith('prebuilds/')).every(file => file.path.startsWith(`prebuilds/${target}/`))).toBe(true);
    const entry = join(root, 'lib/index.js');
    const source = await readFile(entry, 'utf8');
    await appendFile(entry, '\n// tampered');
    await expect(verifyTerminalArtifact(root, hostDesktopTarget)).rejects.toThrow('not intact');
    await rm(entry);
    const outside = join(directory, 'outside.js');
    await writeFile(outside, source);
    await symlink(outside, entry);
    await expect(verifyTerminalArtifact(root, hostDesktopTarget)).rejects.toThrow('non-regular');
    if (platform !== 'win32' && process.platform !== 'win32') {
      await stageTerminalArtifact(root, hostDesktopTarget);
      await chmod(join(root, `prebuilds/${target}/spawn-helper`), 0o644);
      await expect(verifyTerminalArtifact(root, hostDesktopTarget)).rejects.toThrow('not executable');
    }

    const winRoot = join(directory, 'terminal-win32');
    const winStaged = await stageTerminalArtifact(winRoot, { platform: 'win32', arch: 'x64' });
    await expect(verifyTerminalArtifact(winRoot, { platform: 'win32', arch: 'x64' })).resolves.toMatchObject({
      target: 'win32-x64',
    });
    expect(winStaged.files.some(file => file.path === 'prebuilds/win32-x64/conpty/conpty.dll')).toBe(true);
    expect(winStaged.files.some(file => file.path === 'prebuilds/win32-x64/conpty/OpenConsole.exe')).toBe(true);

    expect(resolveTerminalTarget({ platform: 'win32', arch: 'arm64' })).toEqual({
      platform: 'win32',
      arch: 'arm64',
      target: 'win32-arm64',
    });
    expect(() => resolveTerminalTarget({ platform: 'linux', arch: 'x64' })).toThrow('unsupported Desktop terminal target');
  } finally { await rm(directory, { recursive: true, force: true }); }
});
