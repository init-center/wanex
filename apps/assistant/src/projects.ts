export interface KnowledgeProject {
  readonly id: string;
  readonly name: string;
  readonly displayPath: string;
}
export interface ProjectLink {
  readonly revision: number | null;
  readonly project: KnowledgeProject | null;
}
export interface ProjectPage {
  readonly kind: "assistant.projects";
  readonly canPick: boolean;
  readonly projects: readonly KnowledgeProject[];
  readonly link: ProjectLink;
}
export interface ReadProjectsRequest {
  readonly conversationId: string;
}
export interface LinkProjectRequest extends ReadProjectsRequest {
  readonly projectId: string | null;
  readonly expectedRevision: number | null;
}
export type PickProjectResult = {
  readonly kind: "assistant.project-picked";
  readonly project: KnowledgeProject | null;
};
export type LinkProjectResult = {
  readonly kind: "assistant.project-linked" | "assistant.project-link-conflict";
  readonly link: ProjectLink;
};
export interface ProjectsPort {
  read(request: ReadProjectsRequest): Promise<ProjectPage>;
  pick(): Promise<PickProjectResult>;
  link(request: LinkProjectRequest): Promise<LinkProjectResult>;
}
function row(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (
    value === null ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !keys.includes(key))
  )
    throw new Error("Invalid project request");
  return value as Record<string, unknown>;
}
export function parseReadProjects(value: unknown): ReadProjectsRequest {
  const record = row(value, ["conversationId"]);
  if (
    typeof record.conversationId !== "string" ||
    !/^[a-zA-Z0-9_-]{1,256}$/u.test(record.conversationId)
  )
    throw new Error("Invalid group identity");
  return { conversationId: record.conversationId };
}
export function parseLinkProject(value: unknown): LinkProjectRequest {
  const record = row(value, ["conversationId", "projectId", "expectedRevision"]);
  const request = parseReadProjects({ conversationId: record.conversationId });
  if (
    record.projectId !== null &&
    (typeof record.projectId !== "string" || !/^prj_[a-f0-9]{64}$/u.test(record.projectId))
  )
    throw new Error("Invalid project identity");
  if (
    record.expectedRevision !== null &&
    (!Number.isSafeInteger(record.expectedRevision) || (record.expectedRevision as number) < 1)
  )
    throw new Error("Invalid project revision");
  return {
    ...request,
    projectId: record.projectId as string | null,
    expectedRevision: record.expectedRevision as number | null,
  };
}
export function isKnowledgeProject(value: unknown): value is KnowledgeProject {
  try {
    const record = row(value, ["id", "name", "displayPath"]);
    return (
      typeof record.id === "string" &&
      /^prj_[a-f0-9]{64}$/u.test(record.id) &&
      typeof record.name === "string" &&
      record.name.length > 0 &&
      record.name.length <= 512 &&
      typeof record.displayPath === "string" &&
      record.displayPath.length > 0 &&
      record.displayPath.length <= 4096
    );
  } catch {
    return false;
  }
}
function isLink(value: unknown): value is ProjectLink {
  try {
    const record = row(value, ["revision", "project"]);
    return (
      (record.revision === null ||
        (Number.isSafeInteger(record.revision) && (record.revision as number) > 0)) &&
      (record.project === null || isKnowledgeProject(record.project))
    );
  } catch {
    return false;
  }
}
export function isProjectResult(
  value: unknown,
): value is ProjectPage | PickProjectResult | LinkProjectResult {
  try {
    if (value === null || typeof value !== "object" || !("kind" in value)) return false;
    if (value.kind === "assistant.projects") {
      const record = row(value, ["kind", "canPick", "projects", "link"]);
      return (
        typeof record.canPick === "boolean" &&
        Array.isArray(record.projects) &&
        record.projects.every(isKnowledgeProject) &&
        new Set(record.projects.map((project) => project.id)).size === record.projects.length &&
        isLink(record.link)
      );
    }
    if (value.kind === "assistant.project-picked") {
      const record = row(value, ["kind", "project"]);
      return record.project === null || isKnowledgeProject(record.project);
    }
    const record = row(value, ["kind", "link"]);
    return (
      (record.kind === "assistant.project-linked" ||
        record.kind === "assistant.project-link-conflict") &&
      isLink(record.link)
    );
  } catch {
    return false;
  }
}
export function createProjects(port?: ProjectsPort): ProjectsPort {
  return {
    read: (request) => {
      if (!port) throw new Error("Projects are unavailable on this connection");
      return port.read(parseReadProjects(request));
    },
    pick: () => {
      if (!port) throw new Error("This Host has no project picker");
      return port.pick();
    },
    link: (request) => {
      if (!port) throw new Error("Projects are unavailable on this connection");
      return port.link(parseLinkProject(request));
    },
  };
}
