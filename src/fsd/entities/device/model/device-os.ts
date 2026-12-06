const OS_LABELS: Record<string, string> = { macos: "macOS", windows: "Windows", linux: "Linux" };

export function deviceOsLabel(os: string | null): string {
  if (os === null) return "—";
  return OS_LABELS[os] ?? "Other";
}
