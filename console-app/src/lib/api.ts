/**
 * PlateWatch console API client. The sign-in is kept in sessionStorage under the same key and
 * shape as the old console had (server/console/console.js, removed at the switchover), so a tab
 * signed in before the switchover stays signed in.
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

/**
 * For an action of several requests: each is sent as whoever started it, and the action stops when
 * the sign-in changes, so it never carries on under the next person's account or council (review PW04).
 */
export function pinnedApi() {
  const auth = current;
  const check = () => { if (current !== auth) throw new Error('Stopped: the sign-in changed before this finished. Check what was done.'); };
  return async <T = unknown>(method: string, path: string, body?: unknown): Promise<T> => {
    check();
    const data = await api<T>(method, path, body, auth);
    check();
    return data;
  };
}

/** An authenticated image (evidence, thumbnails); null when it is not there. */
export async function imageBlob(path: string): Promise<Blob | null> {
  const res = await fetch(path, { headers: authHeaders(current) });
  return res.ok ? res.blob() : null;
}
/** The same as an object URL. */
export async function imageUrl(path: string): Promise<string | null> {
  const blob = await imageBlob(path);
  return blob && URL.createObjectURL(blob);
}
