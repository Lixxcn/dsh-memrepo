import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import React from 'react'
import { renderToString } from 'react-dom/server'

const require = createRequire(import.meta.url)

/**
 * Load lib/client.js the way DSH's client module loader does: the script calls
 * window.__ModuleLoader__.load({ id, factory }) and the factory receives a
 * require function for the shared module table (only "react" is needed).
 */
async function loadClient() {
  /** @type {any} */
  let definition
  globalThis.window = {
    __ModuleLoader__: {
      load(def) {
        definition = def
      },
    },
  }
  await import('../lib/client.js?client-ui-test')
  assert.ok(definition, 'client script must register a module definition')
  assert.equal(definition.id, 'dsh-shared-memory-sync')
  const plugin = definition.factory((name) => {
    if (name === 'react') return React
    return require(name)
  })
  return plugin
}

test('client module registers a settings.section with localized dictionaries', async () => {
  const plugin = await loadClient()
  assert.deepEqual(plugin.inject, ['slots', 'locale'])
  assert.equal(typeof plugin.apply, 'function')

  /** @type {any[]} */
  const dictionaries = []
  /** @type {any[]} */
  const registrations = []
  const ctx = {
    effect(fn) {
      return fn()
    },
    locale: {
      register(ns, dicts) {
        dictionaries.push({ ns, dicts })
        return () => {}
      },
      bind(ns) {
        const entry = dictionaries.find((item) => item.ns === ns)
        return (key) => entry?.dicts?.zh?.[key] ?? key
      },
    },
    slots: {
      inject(slotName, callback) {
        return callback()
      },
      register(options, component) {
        registrations.push({ options, component })
        return () => {}
      },
    },
  }

  plugin.apply(ctx)

  assert.equal(dictionaries.length, 1)
  assert.equal(dictionaries[0].ns, 'shared-memory')
  assert.equal(dictionaries[0].dicts.zh.nav, '共享记忆')
  assert.equal(dictionaries[0].dicts.en.nav, 'Shared memory')
  // Both baseline locale dictionaries must cover the same keys.
  assert.deepEqual(Object.keys(dictionaries[0].dicts.zh).sort(), Object.keys(dictionaries[0].dicts.en).sort())

  assert.equal(registrations.length, 4)
  const byName = (name) => registrations.find((registration) => registration.options.name === name)
  const { options, component } = byName('settings.section')
  assert.equal(options.id, 'shared-memory')
  assert.equal(typeof options.label, 'function')
  assert.equal(options.label(), '共享记忆')

  // Settings navigation uses the plugin's own icon instead of the shell default (gear).
  const settingsIcon = byName('settings.section.icon')
  assert.ok(settingsIcon, 'settings.section.icon must be registered')
  assert.equal(settingsIcon.options.id, 'shared-memory')
  assert.equal(settingsIcon.options.id, options.id)
  const settingsIconHtml = renderToString(React.createElement(settingsIcon.component, { size: 16, active: true }))
  assert.match(settingsIconHtml, /<svg/)
  assert.match(settingsIconHtml, /fill-rule="evenodd"/)
  assert.match(settingsIconHtml, /fill="currentColor"/)

  const t = ctx.locale.bind('shared-memory')
  const html = renderToString(React.createElement(component, { t }))
  assert.match(html, /共享记忆/)
  assert.match(html, /立即同步/)
  assert.match(html, /仓库设置/)
  assert.match(html, /保存仓库设置/)
  assert.match(html, /怎么配置/)
  assert.match(html, /在 GitHub 新建一个私有仓库/)
  assert.match(html, /通常留空，使用系统 git 凭据/)
  assert.match(html, /owner\/repo/)
  assert.match(html, /git@github\.com:Lixxcn\/shared-memory\.git/)
  assert.match(html, /SSH 地址不需要填这里/)
  assert.match(html, /还没有记忆/)
  assert.match(html, /选择一条核心记忆查看正文、编辑或删除/)
  assert.match(html, /选择一条详细记忆查看正文/)
  // Core memory is visible on the same page as a clickable card, not just a usage bar.
  assert.match(html, /核心记忆（每个新会话自动加载）/)
  assert.match(html, /USER\.md · 用户画像/)
  assert.match(html, /MEMORY\.md · 智能体笔记/)
  assert.match(html, /点击可查看完整内容/)
  assert.match(html, /sm-core-card/)
  assert.equal((html.match(/sm-core-item/g) || []).length >= 2, true)
  assert.match(html, /记忆来源（当前环境）/)
  assert.match(html, /未配置记忆来源（环境）/)
  assert.match(html, /编辑或删除记忆/)
  assert.match(html, /--dsw-alias-label-primary/)
  assert.match(html, /role="tablist"/)
  assert.match(html, /role="tab"[^>]*aria-selected="true"[^>]*>核心记忆</)
  assert.match(html, /role="tab"[^>]*aria-selected="false"[^>]*>详细记忆</)
  assert.match(html, /role="tab"[^>]*aria-selected="false"[^>]*>配置</)
  assert.ok(html.indexOf('>核心记忆<') < html.indexOf('>详细记忆<'))
  assert.ok(html.indexOf('>详细记忆<') < html.indexOf('>配置<'), 'tabs order: core, detailed, config')
  assert.equal((html.match(/role="tabpanel"/g) || []).length, 3)
  // Detailed memory can be filtered by environment scope.
  assert.match(html, /按环境筛选/)
  assert.match(html, /全部环境/)

  const main = byName('main')
  assert.ok(main)
  assert.equal(main.options.key, 'shared-memory')
  assert.equal(main.options.locale, 'shared-memory')
  const mainHtml = renderToString(React.createElement(main.component, { t }))
  assert.match(mainHtml, /sm-panel-page/)
  assert.match(mainHtml, /仓库设置/)

  const sidebar = byName('sidebar.panellist')
  assert.ok(sidebar)
  assert.equal(sidebar.options.id, 'shared-memory')
  assert.equal(sidebar.options.order, 20)
  assert.equal(sidebar.options.label(), '共享记忆')
  const iconHtml = renderToString(React.createElement(sidebar.component, { size: 16, active: true }))
  assert.match(iconHtml, /<svg/)
  // Must not pull a second React copy or a Harness client package into the bundle.
  const source = (await import('node:fs')).readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8')
  assert.doesNotMatch(source, /@deepseek-ai\/dsh-client-ui-primitives/)
  assert.doesNotMatch(source, /require\(['"]@deepseek-ai\//)
  assert.match(source, /body\.core/)
  assert.match(source, /setSelectedCore/)
  assert.match(source, /entry\/save/)
  assert.match(source, /entry\/delete/)
  assert.match(source, /\/api\/core|\$\{API\}\/core/)
  assert.match(source, /sm-modal-backdrop/)
  assert.match(source, /confirmDeleteTitle/)
  assert.match(source, /memorySource/)
  assert.match(source, /envFilter/)
  assert.match(source, /presentEnvironments/)
})
