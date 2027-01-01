import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

test('builds Markdown outside the project with Vue installed only in the project', async () => {
  const root = await mkdtemp(join(import.meta.dirname, 'site-'))
  const srcDir = await mkdtemp(join(tmpdir(), 'vitepress-src-'))
  try {
    await mkdir(join(root, '.vitepress'))
    await writeFile(
      join(root, '.vitepress/config.mjs'),
      `export default { srcDir: ${JSON.stringify(srcDir)} }`
    )
    await writeFile(
      join(srcDir, 'index.md'),
      `<script setup>
import { ref } from 'vue'
const message = ref('External page')
</script>

<p>{{ message }}</p>`
    )

    execFileSync(
      process.execPath,
      [resolve(import.meta.dirname, '../../bin/vitepress.js'), 'build'],
      { cwd: root, stdio: 'pipe' }
    )

    const html = await readFile(
      join(root, '.vitepress/dist/index.html'),
      'utf8'
    )
    expect(html).toContain('<p>External page</p>')
  } finally {
    await rm(srcDir, { recursive: true, force: true })
    await rm(root, { recursive: true, force: true })
  }
})
