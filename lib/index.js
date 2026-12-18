/**
 * shared-memory-sync — DSH host plugin.
 *
 * What it does:
 *   - bootstraps a local clone of the user's shared-memory git repository
 *     (clone / init / remote check / missing skeleton files);
 *   - keeps a derived INDEX.md up to date ~1s after memory files change;
 *   - commits only whitelisted memory paths and syncs in the background
 *     (timer + after-write delay), never on read;
 *   - registers the `shared-memory` skill (body loaded from the repository's
 *     SKILL.md) so every DSH agent knows when and how to read/write memory;
 *   - injects the bounded USER.md / MEMORY.md core memory as a per-session
 *     frozen system-prompt snapshot and registers the `memory` tool;
 *   - registers `/shared-memory status` and `/shared-memory sync`;
 *   - serves a read-only settings page (lib/client.js) through a handful of
 *     same-origin JSON routes.
 */

import Schema from '@deepseek-ai/schemastery'
import { SharedMemoryCore } from './core.js'
import { registerSharedMemoryRoutes } from './routes.js'
import { handleSharedMemoryCommand, STATE_LABELS } from './command.js'

export const name = 'shared-memory-sync'

/** Services that are always present in a full DSH host composition. */
export const inject = ['skills', 'commands']

export const Config = Schema.object({
  repository: Schema.string()
    .default('')
    .description('GitHub 仓库 owner/repo（默认 HTTPS）、完整 HTTPS URL，或 SSH 地址如 git@github.com:owner/repo.git（只配了 SSH key 的机器用这个）。留空 = 仅本地记忆（不 clone/推送）。建议私有仓库。'),
  branch: Schema.string().default('main').description('同步分支。'),
  memoryDir: Schema.string().default('~/shared-memory').description('本地记忆仓库（clone）目录。'),
  syncIntervalMs: Schema.number()
    .min(0)
    .default(300000)
    .description('后台定时同步间隔（毫秒）。0 = 关闭定时同步。'),
  syncAfterWriteDelayMs: Schema.number()
    .min(0)
    .default(15000)
    .description('检测到记忆文件写入后，静默多少毫秒再尝试同步。0 = 关闭写入后同步。'),
  autoCommit: Schema.boolean().default(true).description('同步前自动 commit 白名单内的记忆改动。'),
  credentialRef: Schema.string()
    .default('')
    .description('HTTPS 认证用的 DSH 凭据名（如 SHARED_MEMORY_GITHUB_TOKEN）。留空则用系统 git 凭据。'),
  remote: Schema.string().default('origin').description('git remote 名称。'),
  stateDir: Schema.string()
    .default('~/.dsh/shared-memory-sync')
    .description('同步状态（lastSync/冲突）保存目录；在记忆仓库之外，不会提交。'),
  gitTimeoutMs: Schema.number().min(1000).default(60000).description('单条 git 命令的超时（毫秒）。'),
  userCharLimit: Schema.number().min(1).default(1375).description('USER.md 核心记忆（用户画像）的字符上限。'),
  memoryCharLimit: Schema.number().min(1).default(2200).description('MEMORY.md 核心记忆（智能体笔记）的字符上限。'),
  memorySource: Schema.string()
    .default('')
    .description('记忆来源（当前环境标识），如 mac-mini 或 tencent-cloud-tokyo。决定注入哪个 environments/<环境>/MEMORY.md，并告诉智能体可读取哪些环境的记忆；留空时只读全局记忆。只能使用字母、数字、点、下划线和连字符。'),
})

const MEMORY_TOOL_DESCRIPTION = [
  'Save durable core facts to persistent shared memory that survives across sessions and devices.',
  'TARGETS: "user" = global user profile (name, role, stable preferences, communication style); "memory" = GLOBAL notes shared across every environment (standing conventions, cross-environment lessons); "environment" = notes for ONLY the current memory source/environment (host, local paths, services, machine-specific tool quirks).',
  'NEVER put environment-specific facts into global "memory"/"user": use target "environment" (requires memorySource configured) so other environments do not read them.',
  'The core blocks are automatically injected into the system prompt at every new session. Reading scope depends only on scope, never on which agent wrote a memory: other agents\' global or current-environment memories are readable.',
  'HOW: make ALL changes to one target in ONE call via the "operations" array (each item: {action, content?, old_text?}). The batch applies atomically and the character limit is checked only on the final result; a single change is a one-item list.',
  'ACTIONS: add a new compact entry; patch replaces exactly one occurrence of old_text inside ONE matched entry and keeps the rest (pass the whole entry as old_text to rewrite it); remove deletes the whole entry matching a unique old_text substring.',
  'IF FULL: the error returns current_entries and how many characters to free. Reissue ONE operations batch that removes or shortens stale entries and adds the new content together.',
  'WHEN: proactively save high-signal facts that will matter in future sessions, even when the user did not say "remember" — stable identity/preferences, standing rules, long-term decisions, and explicit corrections about how to work with the user. Do not wait for an explicit request. Detailed notes live in the memory repo: read INDEX.md first, then only the relevant 1-3 files; long project details belong there, not in the core. Never write inferred traits into core (user memory); uncertain inferences belong only in detailed candidate memories. Skip trivial facts, raw data dumps, one-off details and secrets.',
].join(' ')

const MEMORY_TOOL_PARAMETERS = {
  type: 'object',
  properties: {
    target: { type: 'string', enum: ['user', 'memory', 'environment'], description: 'Which core store: user = global user profile; memory = global notes shared across environments; environment = notes only for the current memory source/environment.' },
    operations: {
      type: 'array',
      description: 'Changes applied atomically in one call against the final character budget; a single change is a one-item list.',
      items: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['add', 'patch', 'remove'] },
          content: { type: 'string', description: 'Required for add and patch. For add, the new entry. For patch, the text that replaces old_text; the rest of the entry is kept.' },
          old_text: { type: 'string', description: 'Required for patch and remove: text from one entry. patch replaces exactly this span once (it must occur once). remove deletes the whole entry. Omit for add.' },
        },
        required: ['action'],
        additionalProperties: false,
      },
    },
  },
  required: ['target', 'operations'],
  additionalProperties: false,
}

function createMemoryTool(core) {
  const source = core.config.memorySource
  const environmentNote = source
    ? `Current memory source (environment): ${source}. Read memories scoped to global or env:${source}; do not use memories scoped only to other environments. Authoring agent/channel never restricts reading.`
    : 'Current memory source (environment) is not configured: only global memories are in scope and target "environment" is unavailable until the user sets 记忆来源 in settings.'
  return {
    name: 'memory',
    description: `${MEMORY_TOOL_DESCRIPTION} ${environmentNote}`,
    parameters: MEMORY_TOOL_PARAMETERS,
    output: {
      schema: { type: 'object', properties: { success: { type: 'boolean' } }, required: ['success'], additionalProperties: true },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
    },
    async execute(args) {
      return core.runMemoryTool(args)
    },
  }
}

/**
 * @param {any} ctx host Cordis context
 * @param {Record<string, unknown>} rawConfig validated plugin config
 */
export function apply(ctx, rawConfig) {
  const core = new SharedMemoryCore(rawConfig, {
    logger: ctx.logger,
    resolveCredential: async (ref) => {
      const credentials = ctx.get('credentials')
      if (!credentials) return undefined
      return await credentials.resolve(ref)
    },
    // A sync can pull a newer SKILL.md (or the bootstrap can refresh an old
    // bundled template); re-register the runtime skill when its text changed.
    onSynced: (status) => {
      if (status && status.state === 'ok') refreshSkill()
    },
  })

  // ── skill ──────────────────────────────────────────────────────────
  /** @type {null | (() => void)} */
  let disposeSkill = null
  /** @type {string | null} */
  let registeredSkillKey = null
  const refreshSkill = () => {
    const skills = ctx.get('skills')
    if (!skills) return
    try {
      const definition = core.getSkill()
      const key = JSON.stringify([definition.name, definition.description, definition.content, definition.path])
      if (key === registeredSkillKey) return
      const previous = disposeSkill
      disposeSkill = null
      registeredSkillKey = null
      if (previous) {
        try {
          previous()
        } catch {
          // already disposed
        }
      }
      disposeSkill = skills.register({
        name: definition.name,
        description: definition.description,
        content: definition.content,
        path: definition.path,
        source: 'runtime',
        provider: 'shared-memory-sync',
      })
      registeredSkillKey = key
    } catch (error) {
      ctx.logger?.warn?.(`[shared-memory] 注册 shared-memory 技能失败：${error?.message ?? error}`)
    }
  }

  ctx.effect(() => {
    refreshSkill()
    return () => {
      if (disposeSkill) {
        try {
          disposeSkill()
        } catch {
          // ignore
        }
        disposeSkill = null
        registeredSkillKey = null
      }
    }
  }, 'shared-memory: skill')

  // ── /shared-memory command ─────────────────────────────────────────
  const commands = ctx.get('commands')
  if (commands) {
    ctx.effect(
      () => commands.register({
        name: 'shared-memory',
        description: '查看或同步共享记忆：/shared-memory status | sync',
        input: { hint: 'status | sync' },
        recordInput: false,
        handler: (invocation) => handleSharedMemoryCommand(core, invocation),
      }),
      'shared-memory: command',
    )
  }

  // ── read-only UI routes ────────────────────────────────────────────
  registerSharedMemoryRoutes(ctx, core)

  // ── Hermes-style bounded core memory ──────────────────────────────
  // The two small files are injected as a frozen, per-Session snapshot.
  ctx.inject(['systemPrompt'], (scope) => {
    const snapshots = new WeakMap()
    scope.effect(() => scope.systemPrompt.section({
      name: 'shared-memory:core',
      order: 950,
      interpolate: false,
      text: (context) => {
        const session = context && context.session
        if (session && typeof session === 'object') {
          if (snapshots.has(session)) return snapshots.get(session)
          const text = core.renderCoreMemorySnapshot()
          snapshots.set(session, text)
          return text
        }
        return core.renderCoreMemorySnapshot()
      },
    }), 'shared-memory: core snapshot')
  })

  ctx.inject(['tools'], (scope) => {
    scope.effect(() => scope.tools.register(createMemoryTool(core)), 'shared-memory: memory tool')
  })

  // ── bootstrap + background sync ───────────────────────────────────
  ctx.effect(() => {
    let disposed = false
    core.start().then((status) => {
      if (disposed) return
      // The repository's SKILL.md may just have been cloned; re-register so
      // the skill body comes from the repository copy when it exists.
      if (status.state !== 'conflict') refreshSkill()
      if (status.state === 'error') {
        ctx.logger?.warn?.(`[shared-memory] 初始化未完成：${status.error ?? 'unknown error'}`)
      } else {
        ctx.logger?.info?.(`[shared-memory] 已就绪：${status.memoryDir}（${STATE_LABELS[status.state] ?? status.state}）`)
      }
    }).catch((error) => {
      ctx.logger?.error?.(`[shared-memory] 启动失败：${error?.message ?? error}`)
    })
    return () => {
      disposed = true
      core.stop()
    }
  }, 'shared-memory: lifecycle')
}
