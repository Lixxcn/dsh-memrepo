import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

let gitEnvReady = false

/** Isolate git configuration (identity, no system/global config, no signing). */
export function initGitEnv() {
  if (gitEnvReady) return
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-gitcfg-'))
  const cfg = path.join(dir, 'gitconfig')
  fs.writeFileSync(
    cfg,
    '[user]\n\tname = Test Memory\n\temail = memory@example.test\n' +
      '[init]\n\tdefaultBranch = main\n' +
      '[commit]\n\tgpgsign = false\n' +
      '[core]\n\thooksPath = /dev/null\n',
  )
  process.env.GIT_CONFIG_GLOBAL = cfg
  process.env.GIT_CONFIG_NOSYSTEM = '1'
  process.env.GIT_TERMINAL_PROMPT = '0'
  process.env.GIT_AUTHOR_DATE = '2026-12-16T10:00:00+08:00'
  process.env.GIT_COMMITTER_DATE = '2026-12-16T10:00:00+08:00'
  gitEnvReady = true
}

export function makeTemp(prefix = 'sm-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}

export function git(cwd, args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', env: process.env, stdio: ['ignore', 'pipe', 'pipe'] })
}

export function initBareRemote(dir) {
  fs.mkdirSync(dir, { recursive: true })
  git(dir, ['init', '--bare', '--initial-branch=main'])
}

export function writeMemory(dir, rel, options = {}) {
  const {
    title = '测试记忆',
    summary = '一条用于测试的记忆摘要。',
    type = 'fact',
    status = 'confirmed',
    updated = '2026-12-16',
    created = updated,
    tags = ['测试'],
    source = 'test',
    scope,
    body = '这是正文。',
  } = options
  const absolute = path.join(dir, ...rel.split('/'))
  fs.mkdirSync(path.dirname(absolute), { recursive: true })
  const tagsLine = `[${tags.join(', ')}]`
  const text = [
    '---',
    `title: ${title}`,
    `summary: ${summary}`,
    `type: ${type}`,
    `status: ${status}`,
    `created: ${created}`,
    `updated: ${updated}`,
    `source: ${source}`,
    ...(scope !== undefined ? [`scope: ${scope}`] : []),
    `tags: ${tagsLine}`,
    '---',
    '',
    body,
    '',
  ].join('\n')
  fs.writeFileSync(absolute, text, 'utf8')
  return absolute
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export async function waitFor(predicate, timeoutMs = 4000, intervalMs = 25) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await predicate()
    if (value) return value
    if (Date.now() > deadline) throw new Error(`waitFor timed out after ${timeoutMs}ms`)
    await sleep(intervalMs)
  }
}

/** A logger that stays quiet unless something goes wrong in a test. */
export function silentLogger() {
  const messages = []
  const push = (level) => (...args) => messages.push({ level, text: args.map(String).join(' ') })
  return {
    messages,
    info: push('info'),
    warn: push('warn'),
    error: push('error'),
    debug: () => {},
  }
}
