export function appBuild(
  env: Record<string, string | undefined>,
  git: (args: string) => string,
): { commit: string; branch: string; number: number | null };
