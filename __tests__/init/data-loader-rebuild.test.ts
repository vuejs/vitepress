import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const repo = fileURLToPath(new URL('../..', import.meta.url))
const exec = promisify(execFile)
let root: string

// Run both builds in one native Node process, as a consumer of the package.
function runBuilds(steps: string) {
  return exec(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      [
        "import assert from 'node:assert/strict'",
        "import { writeFile } from 'node:fs/promises'",
        "import { build } from 'vitepress'",
        'const root = process.argv[1]',
        "const input = value => writeFile(root + '/value.txt', value)",
        steps
      ].join('\n'),
      root
    ],
    { cwd: repo }
  )
}

beforeEach(async () => {
  root = await mkdtemp(path.join(repo, '.data-rebuild-'))
  await writeFile(
    path.join(root, 'index.md'),
    "<script setup>\nimport { data } from './value.data.js'\n</script>\n\n<p>{{ data }}</p>"
  )
  await writeFile(
    path.join(root, 'value.data.js'),
    [
      "import { appendFileSync, readFileSync } from 'node:fs'",
      'export default {',
      "  watch: './value.txt',",
      '  load([file]) {',
      "    const value = readFileSync(file, 'utf8')",
      "    appendFileSync(file + '.calls', value + '\\n')",
      "    if (value === 'invalid') throw new Error('invalid fixture value')",
      '    return value',
      '  }',
      '}'
    ].join('\n')
  )
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

test('loads data once per build and emits the changed value in the client chunk', async () => {
  await runBuilds(
    [
      "await input('fixture-before')",
      'await build(root)',
      "await input('fixture-after')",
      'await build(root)'
    ].join('\n')
  )

  const dist = path.join(root, '.vitepress/dist')
  const hashes = JSON.parse(
    await readFile(path.join(dist, 'hashmap.json'), 'utf8')
  )
  const chunk = await readFile(
    path.join(dist, 'assets', `index.md.${hashes['index.md']}.js`),
    'utf8'
  )
  expect(chunk).toContain('fixture-after')
  expect(chunk).not.toContain('fixture-before')
  expect(await readFile(path.join(root, 'value.txt.calls'), 'utf8')).toBe(
    'fixture-before\nfixture-after\n'
  )
})

test('recovers after a rejected data loader when its input is fixed', async () => {
  await runBuilds(
    [
      "await input('invalid')",
      'await assert.rejects(build(root), /invalid fixture value/)',
      "await input('fixture-recovered')",
      'await build(root)'
    ].join('\n')
  )

  const html = await readFile(
    path.join(root, '.vitepress/dist/index.html'),
    'utf8'
  )
  expect(html).toContain('<p>fixture-recovered</p>')
  expect(await readFile(path.join(root, 'value.txt.calls'), 'utf8')).toBe(
    'invalid\nfixture-recovered\n'
  )
})
