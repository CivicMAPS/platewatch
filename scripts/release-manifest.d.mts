type Entry = Record<string, unknown>;
export function nextManifest<A extends Entry, W extends Entry & { nativeHash: string }>(
  prev: { apk?: A | null; web?: W | null } | null,
  next: { commit: string; publishedAt: string; apk: A; web: W },
): { schema: 1; publishedAt: string; commit: string; apk: A; web: W };
