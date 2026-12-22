import { useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { api, clearAuth, loadAuth, saveAuth, setRequestAuth, type Auth } from '../../lib/api';
import { resetKept } from '../../lib/kept';
import { setDisplayTimeZone } from '../../lib/councilTime';

type Me = Pick<Auth, 'role' | 'name' | 'team' | 'branch' | 'council' | 'radioEscalateSeconds' | 'testIssues' | 'timeZone'>;

interface AuthValue {
  /** The signed-in member of staff; null until they have signed in (a role is known). */
  auth: Auth | null;
  /** Ask the server who this sign-in is (/api/console/me) and keep it. */
  complete: (partial: Auth) => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  /** Query keys carry no account or branch, so nothing cached, and no kept page state, may outlive the sign-in that fetched it. */
  const dropCache = useCallback(async () => { await qc.cancelQueries(); qc.clear(); resetKept(); }, [qc]);
  const [auth, setAuth] = useState<Auth | null>(() => {
    const stored = loadAuth();
    setRequestAuth(stored);
    setDisplayTimeZone(stored?.timeZone);
    return stored?.role ? stored : null;
  });

  const complete = useCallback(async (partial: Auth) => {
    const me = await api<Me>('GET', '/api/console/me', undefined, partial);
    const next: Auth = { ...partial, role: me.role, name: me.name, team: me.team, branch: me.branch, council: me.council,
      radioEscalateSeconds: me.radioEscalateSeconds, testIssues: !!me.testIssues, timeZone: me.timeZone };
    await dropCache();
    saveAuth(next);
    setRequestAuth(next);
    setDisplayTimeZone(next.timeZone);
    setAuth(next);
  }, [dropCache]);

  const signOut = useCallback(async () => {
    if (auth?.session) await api('POST', '/api/auth/logout').catch(() => undefined);
    clearAuth();
    setRequestAuth(null);
    await dropCache();
    setAuth(null);
  }, [auth, dropCache]);

  const value = useMemo(() => ({ auth, complete, signOut }), [auth, complete, signOut]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const v = useContext(AuthContext);
  if (!v) throw new Error('useAuth outside AuthProvider');
  return v;
}

export { isLead, isManager } from './roles';
