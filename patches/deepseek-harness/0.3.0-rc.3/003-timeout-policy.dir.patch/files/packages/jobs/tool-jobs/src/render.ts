/**
 * Model-facing rendering of registry reads: the consuming delta as the
 * shell tools have always shown it (stdout, then one marked stderr section),
 * the `[status: …]` line, and the public job projection the tool schemas
 * expose.
 * @module @deepseek-ai/dsh-tool-jobs/render
 */

import type { JobChunk, JobView } from '@deepseek-ai/dsh-jobs/view'
import { settingNumber } from '@deepseek-ai/dsh-timeout'

/** Job state safe for model-authored programs; ownership and offsets are omitted. */
export interface PublicJobSnapshot {
  id: string
  kind: string
  label: string
  status: JobView['status']
  /** The live progress line while running, the terminal reason once settled. */
  detail?: string
  startedAt: number
  /** Last output/progress/settlement time; absent on older projections. */
  updatedAt?: number
  finishedAt?: number
}

/**
 * The one-line qualifier the model reads beside a status: live progress while
 * the job runs, the terminal reason once it settled.
 * @param job - the job projection.
 * @returns the qualifier, or undefined when the job carries neither.
 */
export function jobDetail(job: Pick<JobView, 'progress' | 'detail'>): string | undefined {
  return job.progress ?? job.detail
}

/**
 * Remove ownership, offsets, and limits from a registry projection.
 * @param job - the registry projection.
 * @returns the model-safe projection.
 */
export function publicJob(job: JobView): PublicJobSnapshot {
  const detail = jobDetail(job)
  return {
    id: job.id,
    kind: job.kind,
    label: job.label,
    status: job.status,
    ...detail !== undefined ? { detail } : {},
    startedAt: job.startedAt,
    ...job.updatedAt !== undefined ? { updatedAt: job.updatedAt } : {},
    ...job.finishedAt !== undefined ? { finishedAt: job.finishedAt } : {},
  }
}

/**
 * Render a compact elapsed duration: `45s`, `2h05m`, `3d2h`.
 * @param ms - non-negative elapsed milliseconds.
 * @returns the model-facing duration.
 */
function elapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h${String(minutes % 60).padStart(2, '0')}m`
  return `${Math.floor(hours / 24)}d${hours % 24}h`
}

/**
 * Render generic status with optional detail and, for a long-running live job,
 * its elapsed and idle durations. Fast jobs keep the original short line; the
 * timing appears only after the configured `job.status.afterMs` threshold
 * (default 5 minutes), so a loop that silently spins for hours becomes
 * visible on the very read that used to say only `running`.
 *
 * @param snapshot - job state to render.
 * @param now - current epoch ms; injectable for tests.
 * @returns a bracketed status line.
 */
export function statusLine(
  snapshot: Pick<PublicJobSnapshot, 'status' | 'detail'> & Partial<Pick<PublicJobSnapshot, 'startedAt' | 'updatedAt'>>,
  now = Date.now(),
): string {
  const base = snapshot.detail !== undefined
    ? `[status: ${snapshot.status}, ${snapshot.detail}]`
    : `[status: ${snapshot.status}]`
  if (snapshot.status !== 'running' && snapshot.status !== 'stopping') return base
  if (snapshot.startedAt === undefined) return base
  const threshold = Math.max(0, settingNumber('job.status.afterMs', 300_000))
  const running = Math.max(0, now - snapshot.startedAt)
  const idle = snapshot.updatedAt === undefined ? 0 : Math.max(0, now - snapshot.updatedAt)
  if (running < threshold && idle < threshold) return base
  const timing = `${elapsed(running)}, idle ${elapsed(idle)}`
  return snapshot.detail !== undefined
    ? `[status: ${snapshot.status} ${timing}, ${snapshot.detail}]`
    : `[status: ${snapshot.status} ${timing}]`
}

/**
 * Render one consuming read for the model: stdout and unlabeled chunks in
 * order, then every stderr chunk in one `[stderr]` section, exactly as the
 * shell tools render a foreground result. `log` chunks are producer
 * narration for observers and never reach the model. Lost bytes — the cursor
 * fell behind the ring's retention, or a model-visible chunk carries a
 * producer-side gap — end the read with the shell tools' dropped-output
 * notice, naming the spill files the job's sources keep.
 * @param chunks - the chunks since the model cursor, in offset order.
 * @param lossy - whether bytes before `chunks` were evicted unread.
 * @param spillPaths - the complete-stream files the job currently advertises (`JobView.output.spillPaths`).
 * @returns the delta text, possibly empty.
 */
export function renderModelDelta(chunks: readonly JobChunk[], lossy: boolean, spillPaths: readonly string[]): string {
  const visible = chunks.filter(chunk => chunk.channel !== 'log')
  const out = visible.filter(chunk => chunk.channel !== 'stderr').map(chunk => chunk.text).join('')
  const err = visible.filter(chunk => chunk.channel === 'stderr').map(chunk => chunk.text).join('')
  const separator = out.length > 0 && !out.endsWith('\n') ? '\n' : ''
  const body = out + (err.length > 0 ? `${separator}[stderr]\n${err}` : '')
  if (!lossy && !visible.some(chunk => chunk.gapBefore === true)) return body
  const notice = `[some output was dropped from memory; full output: ${spillPaths.length > 0 ? spillPaths.join(', ') : '(unavailable)'}]`
  return `${body}${body.length > 0 && !body.endsWith('\n') ? '\n' : ''}${notice}`
}
