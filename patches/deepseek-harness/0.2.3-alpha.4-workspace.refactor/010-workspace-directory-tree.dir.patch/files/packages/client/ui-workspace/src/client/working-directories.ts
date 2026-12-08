/**
 * Night Cruising working directories: a browser-local registry that lets an
 * arbitrary directory organize the Workspace sidebar as a directory tree.
 *
 * A working directory owns no Sessions and never changes an agent's read or
 * write scope; it only decides how the sidebar groups rows. Overlap with a
 * real Workspace is a path join at render time, not a second identity.
 */
import { folderPath } from './tree.ts'

/** One registered working directory. Paths use Host spelling, like `WorkspaceView.path`. */
export interface WorkingDirectoryRecord {
  /** Stable identity unrelated to any Workspace id; removing the directory keeps it. */
  readonly id: string
  /** Absolute path in Host spelling (POSIX `/` or a Windows drive/UNC path). */
  readonly path: string
  /** User-visible title; an empty string falls back to the path's last segment. */
  readonly title: string
  /** ISO-8601 creation instant, used only for ordering and diagnostics. */
  readonly createdAt: string
  /**
   * Relative-address piercing. When true the node's relative address is rooted
   * at the topmost working directory instead of the nearest child one.
   */
  readonly pierceRelative: boolean
}

/** The whole persisted registry plus the directory tree's expansion state. */
export interface WorkingDirectoryRegistry {
  readonly version: 1
  readonly directories: readonly WorkingDirectoryRecord[]
  /** Expansion by normalized path; absent means collapsed. */
  readonly expansion: Readonly<Record<string, boolean>>
}


/**
 * Normalize a path for registry comparison and tree keys.
 * @param path - Host-spelled absolute path.
 * @returns the separator-normalized path without trailing separators.
 */
export function normalizedDirectoryPath(path: string): string {
  return folderPath(path)
}

/**
 * Look up one registered working directory by normalized path.
 * @param registry - persisted registry.
 * @param path - Host-spelled absolute path.
 * @returns the record, or undefined when the path is not a working directory.
 */
export function findWorkingDirectory(
  registry: WorkingDirectoryRegistry,
  path: string,
): WorkingDirectoryRecord | undefined {
  const wanted = normalizedDirectoryPath(path)
  return registry.directories.find(record => normalizedDirectoryPath(record.path) === wanted)
}

/**
 * Every registered working directory path, normalized and deduplicated.
 * @param registry - persisted registry.
 * @returns normalized paths in registration order.
 */
export function workingDirectoryPaths(registry: WorkingDirectoryRegistry): string[] {
  const seen = new Set<string>()
  const paths: string[] = []
  for (const record of registry.directories) {
    const path = normalizedDirectoryPath(record.path)
    if (seen.has(path)) continue
    seen.add(path)
    paths.push(path)
  }
  return paths
}

/**
 * The topmost working directory: the shortest registered path. Piercing a
 * relative address roots it here instead of at the nearest ancestor.
 * @param registry - persisted registry.
 * @returns the shortest normalized path, or undefined when nothing is registered.
 */
export function topmostWorkingDirectory(registry: WorkingDirectoryRegistry): string | undefined {
  return workingDirectoryPaths(registry)
    .slice()
    .sort((left, right) => left.length - right.length || (left < right ? -1 : 1))[0]
}

