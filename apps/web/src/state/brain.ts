import { createBrainEnvironmentAtoms } from "@t3tools/client-runtime/state/filesystem";
import { normalizeProjectPathForComparison } from "@t3tools/client-runtime/state/projects";

import { connectionAtomRuntime } from "../connection/runtime";

export const brainEnvironment = createBrainEnvironmentAtoms(connectionAtomRuntime);

function normalizeComparablePath(
  rawPath: string | null | undefined,
  homeDirectory?: string | null,
): string {
  const trimmed = rawPath?.trim() ?? "";
  if (trimmed.length === 0) return "";
  let expanded = trimmed;
  if (homeDirectory && (trimmed === "~" || trimmed.startsWith("~/") || trimmed.startsWith("~\\"))) {
    const cleanHome = homeDirectory.replace(/[\\/]+$/u, "");
    expanded = trimmed === "~" ? cleanHome : `${cleanHome}${trimmed.slice(1)}`;
  }
  return normalizeProjectPathForComparison(expanded).replace(/\/+$/u, "");
}

export function isWorkspaceInsideBrainVault(
  candidatePath: string | null | undefined,
  configuredVaultPath: string | null | undefined,
  homeDirectory?: string | null,
): boolean {
  const vault = normalizeComparablePath(configuredVaultPath, homeDirectory);
  const candidate = normalizeComparablePath(candidatePath, homeDirectory);
  if (vault.length === 0 || candidate.length === 0) return false;
  return candidate === vault || candidate.startsWith(`${vault}/`);
}

export function slugifyBrainProjectName(projectName: string): string {
  return projectName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "");
}
