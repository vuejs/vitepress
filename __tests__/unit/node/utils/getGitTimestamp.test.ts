import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import * as crossSpawn from 'cross-spawn'
import {
  cacheAllGitTimestamps,
  getGitTimestamp
} from 'node/utils/getGitTimestamp'
import { slash } from 'shared/shared'

vi.mock('cross-spawn', { spy: true })

function git(cwd: string, ...args: string[]) {
  execFileSync(
    'git',
    [
      '-c',
      'user.name=test',
      '-c',
      'user.email=test@example.com',
      '-c',
      'commit.gpgsign=false',
      ...args
    ],
    { cwd, stdio: 'ignore' }
  )
}

function write(file: string, content: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, content)
}

// `git log -1` calls made by getGitTimestamp on a cache miss
function singleFileLogCalls() {
  return vi
    .mocked(crossSpawn.spawn)
    .mock.calls.filter(([, args]) => args?.[0] === 'log' && args[1] === '-1')
    .length
}

describe('node/utils/getGitTimestamp', () => {
  let root: string
  let srcDir: string

  beforeAll(() => {
    root = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'vitepress-git-'))
    )
    srcDir = path.join(root, 'docs')
    write(path.join(root, '.gitignore'), 'docs/generated/\ndocs/nested/\n')
    write(path.join(srcDir, 'index.md'), '# Home\n')
    write(path.join(srcDir, 'generated/a.md'), '# A\n')
    write(path.join(srcDir, 'generated/b.md'), '# B\n')
    git(root, 'init', '-q')
    git(root, 'add', '-A')
    git(root, 'commit', '-q', '-m', 'init')

    // an independent repository inside the source dir: its files are not in
    // the outer history but still have their own
    write(path.join(srcDir, 'nested/c.md'), '# C\n')
    git(path.join(srcDir, 'nested'), 'init', '-q')
    git(path.join(srcDir, 'nested'), 'add', '-A')
    git(path.join(srcDir, 'nested'), 'commit', '-q', '-m', 'init')
  })

  afterAll(() => {
    fs.rmSync(root, { recursive: true, force: true })
  })

  beforeEach(async () => {
    await cacheAllGitTimestamps(srcDir)
    vi.mocked(crossSpawn.spawn).mockClear()
  })

  test('returns cached timestamps for committed pages', async () => {
    const ts = await getGitTimestamp(slash(path.join(srcDir, 'index.md')))
    expect(ts).toBeGreaterThan(0)
    expect(singleFileLogCalls()).toBe(0)
  })

  test('does not spawn git for each untracked page', async () => {
    const a = slash(path.join(srcDir, 'generated/a.md'))
    const b = slash(path.join(srcDir, 'generated/b.md'))

    expect(await getGitTimestamp(a)).toBe(0)
    expect(await getGitTimestamp(b)).toBe(0)
    expect(await getGitTimestamp(a)).toBe(0)

    expect(singleFileLogCalls()).toBe(0)
  })

  test('lists untracked pages once for concurrent lookups', async () => {
    const files = ['generated/a.md', 'generated/b.md', 'index.md'].map((f) =>
      slash(path.join(srcDir, f))
    )
    await Promise.all([...files, ...files].map((f) => getGitTimestamp(f)))

    const lsFiles = vi
      .mocked(crossSpawn.spawn)
      .mock.calls.filter(([, args]) => args?.[0] === 'ls-files')
    expect(lsFiles).toHaveLength(1)
    expect(singleFileLogCalls()).toBe(0)
  })

  test('still reads the history of pages from a nested repository', async () => {
    const c = slash(path.join(srcDir, 'nested/c.md'))

    expect(await getGitTimestamp(c)).toBeGreaterThan(0)
    expect(await getGitTimestamp(c)).toBeGreaterThan(0)

    expect(singleFileLogCalls()).toBe(1)
  })
})
