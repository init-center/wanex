import { mkdtemp, rm, readFile, appendFile, symlink, chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it, expect } from 'vite-plus/test';
import { stageTerminalArtifact, verifyTerminalArtifact } from '../scripts/terminal-artifact.mjs';

it('stages an executable target-only PTY and detects tampering or redirected entries', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wanex-terminal-'));
  try {
    const root = join(directory, 'terminal');
    const staged = await stageTerminalArtifact(root);
    const manifest = await verifyTerminalArtifact(root);
    expect(manifest.files).toEqual(staged.files);
    expect(staged.files.some(file => file.path === 'LICENSE')).toBe(true);
    expect(staged.files.some(file => file.path.endsWith('.node'))).toBe(true);
    expect(staged.files.every(file => !/(?:node_modules|test|\.map$|\.pdb$)/u.test(file.path))).toBe(true);
    expect(staged.files.filter(file => file.path.startsWith('prebuilds/')).every(file => file.path.startsWith(`prebuilds/${process.platform}-${process.arch}/`))).toBe(true);
    const entry = join(root, 'lib/index.js');
    const source = await readFile(entry, 'utf8');
    await appendFile(entry, '\n// tampered');
    await expect(verifyTerminalArtifact(root)).rejects.toThrow('not intact');
    await rm(entry);
    const outside = join(directory, 'outside.js');
    const { writeFile } = await import('node:fs/promises'); await writeFile(outside, source);
    await symlink(outside, entry);
    await expect(verifyTerminalArtifact(root)).rejects.toThrow('non-regular');
    if (process.platform !== 'win32') {
      await stageTerminalArtifact(root);
      await chmod(join(root, `prebuilds/${process.platform}-${process.arch}/spawn-helper`), 0o644);
      await expect(verifyTerminalArtifact(root)).rejects.toThrow('not executable');
    }
  } finally { await rm(directory, { recursive: true, force: true }); }
});
