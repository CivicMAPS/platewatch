/**
 * PlateWatch console API client. The sign-in is kept in sessionStorage under the same key and
 * shape as the current console (server/console/console.js), so staff can move between the two
 * consoles during the port without signing in again.
 */
export type Role = 'officer' | 'dispatch' | 'team_supervisor' | 'compliance_lead';
export const ROLE_LABEL: Record<Role, string> = { officer: 'Officer', dispatch: 'Dispatch', team_supervisor: 'Team supervisor', compliance_lead: 'Compliance lead' };

export type ContextOption = { id: string; councilName: string; branchName: string; council?: string };
export type Auth = {
  /** Legacy console token (development or OIDC access token), with the roster pick. */
  token?: string;
  staffId?: string;
  /** An account session (WS4 S1b), and the council branch context chosen. */
  session?: string;
  context?: string;
  account?: { mustChangePassword?: boolean; [k: string]: unknown };
  contexts?: ContextOption[];
  role?: Role;
  name?: string;
  team?: string | null;
  branch?: string;
  council?: string;
  radioEscalateSeconds?: number;
  testIssues?: boolean;
  timeZone?: string;
};

const KEY = 'pw-console';

export function loadAuth(): Auth | null {
  try { return JSON.parse(sessionStorage.getItem(KEY) || 'null') as Auth | null; } catch { return null; }
}
export function saveAuth(auth: Auth) { sessionStorage.setItem(KEY, JSON.stringify(auth)); }
export function clearAuth() { sessionStorage.removeItem(KEY); }

export function authHeaders(auth: Auth | null): Record<string, string> {
  if (!auth) return {};
  if (auth.session) return { 'X-PlateWatch-Session': auth.session, ...(auth.context ? { 'X-CivicMAPS-Context': auth.context } : {}) };
  return { ...(auth.token ? { Authorization: `Bearer ${auth.token}` } : {}), ...(auth.staffId ? { 'X-Staff-Id': auth.staffId } : {}) };
}

/** A refusal from the server, with its reason (e.g. duplicate_name) and details. */
export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string, readonly details?: unknown) { super(message); }
}

/** Sign-in in use; the auth provider keeps it current. */
let current: Auth | null = loadAuth();
export function setRequestAuth(auth: Auth | null) { current = auth; }

export async function api<T = unknown>(method: string, path: string, body?: unknown, auth: Auth | null = current): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: { ...authHeaders(auth), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data: unknown = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (!res.ok) {
    const d = (data ?? {}) as { message?: string; error?: string; details?: unknown };
    throw new ApiError(d.message || `HTTP ${res.status}`, res.status, d.error, d.details);
  }
  return data as T;
}

/** An authenticated image (evidence, thumbnails) as an object URL; null when it is not there. */
export async function imageUrl(path: string): Promise<string | null> {
  const res = await fetch(path, { headers: authHeaders(current) });
  if (!res.ok) return null;
  return URL.createObjectURL(await res.blob());
}
