export interface DesktopArtifactSummary {
  id: string;
  title: string;
  format: "markdown";
  created_at: string;
  updated_at: string;
  content_bytes: number;
}

export interface DesktopArtifact extends Omit<DesktopArtifactSummary, "content_bytes"> {
  content: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseIdentity(value: Record<string, unknown>): Omit<DesktopArtifact, "content"> {
  if (
    typeof value.id !== "string" ||
    !value.id ||
    typeof value.title !== "string" ||
    !value.title ||
    value.title.length > 160 ||
    value.format !== "markdown" ||
    typeof value.created_at !== "string" ||
    typeof value.updated_at !== "string"
  ) {
    throw new Error("The backend returned an invalid artifact.");
  }
  return {
    id: value.id,
    title: value.title,
    format: "markdown",
    created_at: value.created_at,
    updated_at: value.updated_at,
  };
}

export function parseDesktopArtifactSummary(value: unknown): DesktopArtifactSummary {
  if (!isRecord(value)) throw new Error("The backend returned an invalid artifact.");
  const identity = parseIdentity(value);
  if (
    typeof value.content_bytes !== "number" ||
    !Number.isInteger(value.content_bytes) ||
    value.content_bytes < 1 ||
    value.content_bytes > 512_000
  ) {
    throw new Error("The backend returned an invalid artifact.");
  }
  return { ...identity, content_bytes: value.content_bytes };
}

export function parseDesktopArtifact(value: unknown): DesktopArtifact {
  if (!isRecord(value) || typeof value.content !== "string" || !value.content.trim()) {
    throw new Error("The backend returned an invalid artifact.");
  }
  return { ...parseIdentity(value), content: value.content };
}
