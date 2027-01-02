const PROJECTS_PATH = "/projects";
const NEW_PROJECT_PATH = "/p/new";

export function projectsPath(): string {
  return PROJECTS_PATH;
}

export function newProjectPath(): string {
  return NEW_PROJECT_PATH;
}

export function projectHomePath(id: string) {
  return `${projectsPath()}/${encodeURIComponent(id)}`;
}

export function projectAnnouncementPath(projectId: string, runId: string) {
  return `${projectHomePath(projectId)}/announcements/${encodeURIComponent(runId)}`;
}

export function pageAfter(path: string, cursor: string) {
  return `${path}?after=${encodeURIComponent(cursor)}`;
}
