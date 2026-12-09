import { once } from 'node:events'
import fs from 'node:fs'
import path from 'node:path'
import { Transform, type TransformCallback } from 'node:stream'

import { spawn, spawnSync } from 'cross-spawn'
import { createDebug } from 'obug'

import { slash } from '../shared'

const debug = createDebug('vitepress:git')
const cache = new Map<string, number>()

// set by cacheAllGitTimestamps, used to list the pages without history
let untrackedScan: { root: string; pathspec: string[] } | undefined
let untrackedPromise: Promise<void> | undefined
let scanId = 0

const RS = 0x1e
const NUL = 0x00
const LF = 0x0a

interface GitLogRecord {
  ts: number
  files: string[]
}

type State = 'READ_TS' | 'READ_FILE'

class GitLogParser extends Transform {
  #state: State = 'READ_TS'
  #tsBytes: number[] = []
  #fileBytes: number[] = []
  #files: string[] = []

  constructor() {
    super({ readableObjectMode: true })
  }

  override _transform(
    chunk: Buffer,
    _enc: BufferEncoding,
    cb: TransformCallback
  ): void {
    try {
      for (let i = 0; i < chunk.length; i++) {
        const b = chunk[i] === LF ? NUL : chunk[i] // treat LF as NUL

        switch (this.#state) {
          case 'READ_TS': {
            if (b === RS) {
              // ignore
            } else if (b === NUL) {
              this.#state = 'READ_FILE'
            } else {
              this.#tsBytes.push(b)
            }
            break
          }

          case 'READ_FILE': {
            if (b === RS) {
              this.#emitRecord()
            } else if (b === NUL) {
              if (this.#fileBytes.length > 0) {
                this.#files.push(Buffer.from(this.#fileBytes).toString('utf8'))
                this.#fileBytes.length = 0
              }
            } else {
              this.#fileBytes.push(b)
            }
            break
          }
        }
      }

      cb()
    } catch (err) {
      cb(err as Error)
    }
  }

  override _flush(cb: TransformCallback): void {
    try {
      if (this.#state === 'READ_FILE') {
        if (this.#fileBytes.length > 0) {
          throw new Error('GitLogParser: unexpected EOF while reading filename')
        } else {
          this.#emitRecord()
        }
      }

      cb()
    } catch (err) {
      cb(err as Error)
    }
  }

  #emitRecord(): void {
    const ts = Buffer.from(this.#tsBytes).toString('utf8')
    const rec: GitLogRecord = {
      ts: Number.parseInt(ts, 10) * 1000,
      files: this.#files.slice()
    }
    if (rec.ts > 0 && rec.files.length > 0) this.push(rec)

    this.#tsBytes.length = 0
    this.#fileBytes.length = 0
    this.#files.length = 0
    this.#state = 'READ_TS'
  }
}

export async function cacheAllGitTimestamps(
  root: string,
  pathspec: string[] = ['*.md']
): Promise<void> {
  const cp = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd: root })
  if (cp.error) throw cp.error
  const gitRoot = cp.stdout.toString('utf8').trim()

  const args = [
    'log',
    '--pretty=format:%x1e%at%x00', // RS + epoch + NUL
    '--name-only',
    '-z',
    '--',
    ...pathspec
  ]

  cache.clear()
  untrackedScan = { root, pathspec }
  untrackedPromise = undefined
  scanId++
  const child = spawn('git', args, { cwd: root })
  const records = child.stdout.pipe(new GitLogParser())
  child.on('error', (err) => records.destroy(err))

  for await (const rec of records as AsyncIterable<GitLogRecord>) {
    for (const file of rec.files) {
      const slashed = slash(path.resolve(gitRoot, file))
      if (!cache.has(slashed)) cache.set(slashed, rec.ts)
    }
  }
}

export async function getGitTimestamp(file: string): Promise<number> {
  if (cache.has(file)) return cache.get(file)!

  // pages without history (untracked or gitignored, e.g. generated ones) are
  // not in the cache: list them all with one git call instead of one per page
  if (untrackedScan) {
    await (untrackedPromise ??= cacheUntrackedFiles(untrackedScan))
    if (cache.has(file)) return cache.get(file)!
  }

  // files created after startup in dev, or files git reports under another
  // path (nested repositories, symlinks, different casing)
  debug(`[cache miss] ${file}`)

  if (!fs.existsSync(file)) return 0

  const child = spawn(
    'git',
    ['log', '-1', '--pretty=%at', '--', path.basename(file)],
    { cwd: path.dirname(file) }
  )

  let output = ''
  child.stdout.on('data', (d) => (output += String(d)))
  await once(child, 'close')

  const ts = Number.parseInt(output.trim(), 10) * 1000
  cache.set(file, ts > 0 ? ts : 0)
  return cache.get(file)!
}

async function cacheUntrackedFiles({
  root,
  pathspec
}: {
  root: string
  pathspec: string[]
}): Promise<void> {
  const id = scanId
  // without --exclude-standard, gitignored files are listed too
  const args = [
    'ls-files',
    '--others',
    '-z',
    '--',
    ...pathspec,
    ':(exclude,glob)**/node_modules/**'
  ]
  const child = spawn('git', args, { cwd: root })

  let output = ''
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', (d: string) => (output += d))
  try {
    const [code] = await once(child, 'close')
    if (code !== 0) return
  } catch (err) {
    // fall back to one git call per page
    debug(`[ls-files failed] ${(err as Error).message}`)
    return
  }
  // cacheAllGitTimestamps ran again meanwhile
  if (id !== scanId) return

  for (const file of output.split('\0')) {
    if (!file) continue
    const slashed = slash(path.resolve(root, file))
    if (!cache.has(slashed)) cache.set(slashed, 0)
  }
}
