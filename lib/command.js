/**
 * Status formatting and the `/shared-memory` slash command handler.
 * Kept separate from lib/index.js so it can be unit-tested without loading
 * the DSH-only schemastery import.
 */

export const STATE_LABELS = {
  idle: '待同步',
  ok: '已同步',
  syncing: '同步中…',
  error: '同步失败',
  conflict: '存在冲突，自动同步已暂停',
  unconfigured: '未配置仓库（仅本地）',
}

/** @param {string | null | undefined} iso */
export function formatTime(iso) {
  if (!iso) return '从未'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return String(iso)
  return date.toLocaleString('zh-CN', { hour12: false })
}

/** @param {Record<string, any>} status */
export function formatSharedMemoryStatus(status) {
  const lines = []
  lines.push(`共享记忆：${STATE_LABELS[status.state] ?? status.state}`)
  lines.push(`仓库：${status.repository || '（未配置，仅本地）'}${status.repository ? `（分支 ${status.branch}）` : ''}`)
  lines.push(`本地目录：${status.memoryDir}`)
  lines.push(`记忆来源（环境）：${status.memorySource || '未配置（只读取全局记忆）'}`)
  lines.push(`最后同步：${formatTime(status.lastSyncAt)}`)
  lines.push(`详细记忆条数：${status.memoryCount ?? 0}`)
  if (status.coreMemory?.user && status.coreMemory?.memory) {
    const user = status.coreMemory.user
    const memory = status.coreMemory.memory
    lines.push(`核心记忆：USER.md ${user.chars}/${user.limit} 字符（${user.entryCount ?? 0} 条）· MEMORY.md ${memory.chars}/${memory.limit} 字符（${memory.entryCount ?? 0} 条）`)
    if (status.coreMemory.environment) {
      const environment = status.coreMemory.environment
      lines.push(`环境记忆（${status.memorySource}）：${environment.chars}/${environment.limit} 字符（${environment.entryCount ?? 0} 条）`)
    }
  }
  if (status.ahead > 0 || status.behind > 0) {
    lines.push(`与远端差异：领先 ${status.ahead} 个提交 / 落后 ${status.behind} 个提交`)
  }
  if (status.conflictPaused) {
    lines.push(`冲突文件：${(status.conflictFiles ?? []).join(', ') || '（见错误信息）'}`)
    lines.push('处理完冲突文件后运行 /shared-memory sync 继续。')
  }
  if (status.error) lines.push(`错误：${status.error}`)
  return lines.join('\n')
}

export const COMMAND_HELP =
  '用法：\n' +
  '  /shared-memory status  查看同步状态\n' +
  '  /shared-memory sync    立即同步（也用于在解决冲突后继续）\n' +
  '核心记忆由智能体用 memory 工具维护；详细记忆用普通文件工具读写。插件负责索引与同步。'

/**
 * @param {import('./core.js').SharedMemoryCore} core
 * @param {{ rawInput?: string }} invocation
 */
export async function handleSharedMemoryCommand(core, invocation) {
  const action = String(invocation?.rawInput ?? '').trim().toLowerCase()
  if (action === '' || action === 'help' || action === '帮助') {
    return { kind: 'success', text: COMMAND_HELP }
  }
  if (action === 'status' || action === '状态') {
    return { kind: 'success', text: formatSharedMemoryStatus(core.getStatus()) }
  }
  if (action === 'sync' || action === '同步') {
    const status = await core.sync({ manual: true })
    if (status.state === 'ok') {
      return { kind: 'success', text: `共享记忆同步完成。\n${formatSharedMemoryStatus(status)}` }
    }
    if (status.state === 'unconfigured') {
      return {
        kind: 'success',
        text:
          '尚未配置共享记忆仓库（插件配置 repository 为空），记忆只保存在本地。\n' +
          formatSharedMemoryStatus(status),
      }
    }
    return {
      kind: 'error',
      text: `共享记忆同步未完成：${status.error ?? STATE_LABELS[status.state] ?? status.state}\n${formatSharedMemoryStatus(status)}`,
    }
  }
  return { kind: 'error', text: `未知子命令「${action}」。\n${COMMAND_HELP}` }
}
