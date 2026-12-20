const PACKAGE_ENTRY_PATTERN = /^\/packages\/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\/index\.html$/i;
const SINGLE_ENTRY_PATTERN = /^\/single\/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\/index\.html$/i;

export function isSupportedEntryPath(entryPath: string): boolean {
  return (
    entryPath === "/games/meteor-dash/index.html" ||
    entryPath === "/games/orbit-memory/index.html" ||
    PACKAGE_ENTRY_PATTERN.test(entryPath) ||
    SINGLE_ENTRY_PATTERN.test(entryPath)
  );
}

/**
 * Trust boundary: curated single_html games (/single/<uuid>/index.html) are
 * granted `allow-same-origin` only because NEXT_PUBLIC_GAME_ORIGIN is a
 * separate origin from the portal/admin and API. Games on that origin share
 * one localStorage namespace (used for best-score keys inside try/catch).
 */
export function sandboxAttributesForEntry(entryPath: string): string {
  return SINGLE_ENTRY_PATTERN.test(entryPath) ? "allow-scripts allow-same-origin" : "allow-scripts";
}

export function resolveAdminPreviewPath(entryPath: string, previewToken?: string): string | undefined {
  const zipId = PACKAGE_ENTRY_PATTERN.exec(entryPath)?.[1];
  if (zipId) {
    return previewToken ? `/preview/${zipId}/${encodeURIComponent(previewToken)}/index.html` : undefined;
  }
  const singleId = SINGLE_ENTRY_PATTERN.exec(entryPath)?.[1];
  if (singleId) {
    return previewToken ? `/preview-single/${singleId}/${encodeURIComponent(previewToken)}/index.html` : undefined;
  }
  return entryPath;
}
