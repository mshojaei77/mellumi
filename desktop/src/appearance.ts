export type AppearancePreference = "system" | "light" | "dark";
export type ResolvedAppearance = "light" | "dark";

const STORAGE_KEY = "reactor.appearance";

export function normalizeAppearance(value: string | null): AppearancePreference {
  return value === "light" || value === "dark" ? value : "system";
}

export function resolveAppearance(
  preference: AppearancePreference,
  systemPrefersDark: boolean,
): ResolvedAppearance {
  if (preference === "system") return systemPrefersDark ? "dark" : "light";
  return preference;
}

export function readAppearance(): AppearancePreference {
  try {
    return normalizeAppearance(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return "system";
  }
}

export function applyAppearance(preference: AppearancePreference): void {
  const resolved = resolveAppearance(
    preference,
    window.matchMedia("(prefers-color-scheme: dark)").matches,
  );
  document.documentElement.dataset.appearance = preference;
  document.documentElement.dataset.theme = resolved;
}

export function storeAppearance(preference: AppearancePreference): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, preference);
  } catch {
    // Appearance still applies for this session when browser storage is unavailable.
  }
}
