import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { comparableRemote, expandHome, repositoryUrl } from '../lib/git.js'

test('repositoryUrl turns owner/repo into a GitHub HTTPS URL and passes URLs through', () => {
  assert.equal(repositoryUrl('Lixxcn/shared-memory'), 'https://github.com/Lixxcn/shared-memory.git')
  assert.equal(repositoryUrl('https://github.com/a/b.git'), 'https://github.com/a/b.git')
  assert.equal(repositoryUrl('git@github.com:a/b.git'), 'git@github.com:a/b.git')
  assert.equal(repositoryUrl('/tmp/some/remote.git'), '/tmp/some/remote.git')
  assert.equal(repositoryUrl(''), null)
  assert.equal(repositoryUrl('   '), null)
})

test('comparableRemote equates the common spellings of the same repository', () => {
  const expected = 'github.com/lixxcn/shared-memory'
  assert.equal(comparableRemote('https://github.com/Lixxcn/shared-memory.git'), expected)
  assert.equal(comparableRemote('https://github.com/Lixxcn/shared-memory'), expected)
  assert.equal(comparableRemote('git@github.com:Lixxcn/shared-memory.git'), expected)
  assert.equal(comparableRemote('ssh://git@github.com/Lixxcn/shared-memory.git'), expected)
  assert.notEqual(comparableRemote('https://github.com/Lixxcn/other.git'), expected)
})

test('comparableRemote equates local paths with or without .git suffix', () => {
  const dir = path.resolve('/tmp/sm-somewhere/remote')
  assert.equal(comparableRemote(dir), comparableRemote(dir + '.git'))
  assert.equal(comparableRemote('file://' + dir + '.git'), comparableRemote(dir))
})

test('expandHome expands only a leading tilde', () => {
  const home = process.env.HOME
  assert.equal(expandHome('~/shared-memory'), path.join(home, 'shared-memory'))
  assert.equal(expandHome('~'), home)
  assert.equal(expandHome('/tmp/a~b'), '/tmp/a~b')
  assert.equal(expandHome(''), '')
})
