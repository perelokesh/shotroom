import type { Project } from '@shotroom/shared';

/** The project chosen for the studio's last uploads, kept in this browser. */
const LAST_KEY = 'shotroom.last-upload-project';

export function rememberUploadProject(projectId: string, storage = safeStorage()): void {
  try {
    storage?.setItem(LAST_KEY, projectId);
  } catch {
    // Only a convenience.
  }
}

export function lastUploadProject(storage = safeStorage()): string | null {
  try {
    return storage?.getItem(LAST_KEY) ?? null;
  } catch {
    return null;
  }
}

/**
 * Which project the upload dialog starts on: the page's own project, else the one uploaded to last
 * (if it still exists), else the most recent project. "Imported photos" is only the default when it
 * is the studio's only project: it holds old photos, not new shoots.
 * `projects` are newest first, as the API lists them.
 */
export function defaultProject(
  projects: readonly Pick<Project, 'id' | 'isImported'>[],
  wanted: { pageProjectId?: string | null; lastUsedId?: string | null } = {},
): string | null {
  const exists = (id: string | null | undefined): id is string =>
    !!id && projects.some((project) => project.id === id);
  if (exists(wanted.pageProjectId)) return wanted.pageProjectId;
  if (exists(wanted.lastUsedId)) return wanted.lastUsedId;
  return (projects.find((project) => !project.isImported) ?? projects[0])?.id ?? null;
}

function safeStorage(): Pick<Storage, 'getItem' | 'setItem'> | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}
