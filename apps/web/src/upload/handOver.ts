// Files picked on a project's Overview tab, waiting for its Photos tab to upload them. In memory
// only: they belong to this page view, and a reload rightly forgets them.
const waiting = new Map<string, File[]>();

/** Keeps the files for the project's Photos tab, which opens next. */
export function handOverFiles(projectId: string, files: File[]): void {
  if (files.length > 0) waiting.set(projectId, files);
}

/** The files waiting for this project, once: a second call gets none. */
export function takeHandedFiles(projectId: string): File[] {
  const files = waiting.get(projectId) ?? [];
  waiting.delete(projectId);
  return files;
}
