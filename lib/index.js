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
 *   - registers `/shared-memory status` and `/shared-memory sync`;
 *   - serves a read-only settings page (lib/client.js) through a handful of
 *     same-origin JSON routes.
 *
 * It deliberately registers NO memory search/write tools and never injects
 * memory content into the system prompt.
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
    .description('GitHub 仓库 owner/repo 或完整 URL。留空 = 仅本地记忆（不 clone/推送）。建议私有仓库。'),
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
})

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
  })

  // ── skill ──────────────────────────────────────────────────────────
  /** @type {null | (() => void)} */
  let disposeSkill = null
  const refreshSkill = () => {
    const skills = ctx.get('skills')
    if (!skills) return
    try {
      const definition = core.getSkill()
      const previous = disposeSkill
      disposeSkill = null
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

  // ── bootstrap + background sync ───────────────────────────────────
  ctx.effect(() => {
    let disposed = false
    core.start().then((status) => {
      if (disposed) return
      // The repository's SKILL.md may just have been cloned; re-register so
      // the skill body comes from the repository copy when it exists.
      refreshSkill()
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
