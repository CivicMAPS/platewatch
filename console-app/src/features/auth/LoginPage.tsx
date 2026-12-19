import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { api, ROLE_LABEL, type Auth, type Role } from '../../lib/api';
import { Button, Field, Input, Notice, Select } from '../../components/form';
import { useAuth } from './auth-context';

type Staff = { id: string; name: string; role: Role; team?: string | null };
type Directory = { bootstrap?: boolean; staff: Staff[] };
type Step =
  | { kind: 'account' }
  | { kind: 'password'; partial: Auth; current: string }
  | { kind: 'context'; partial: Auth }
  | { kind: 'token' }
  | { kind: 'pick'; partial: Auth; dir: Directory }
  | { kind: 'bootstrap'; partial: Auth };

/**
 * Sign-in, as the current console has it: an account (email or badge number and password, then a
 * new password if one is due, then the council branch if there is more than one); or the legacy
 * console token, then who you are from the roster (or set up the first manager).
 */
export default function LoginPage() {
  const { complete } = useAuth();
  const [mode, setMode] = useState<string>('development');
  const [accounts, setAccounts] = useState<boolean | null>(null);
  const [step, setStep] = useState<Step | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let off = false;
    (async () => {
      // With accounts on, the server has no /api/auth/mode (it is 404); the token is then the development one.
      const a = await fetch('/api/auth/accounts').then((r) => r.ok).catch(() => false);
      const m = a ? null : await fetch('/api/auth/mode').then((r) => r.json() as Promise<{ mode: string }>).catch(() => null);
      if (off) return;
      if (m) setMode(m.mode);
      setAccounts(a);
      setStep(a ? { kind: 'account' } : { kind: 'token' });
    })();
    return () => { off = true; };
  }, []);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setError(null);
    try { await fn(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };

  const afterAccount = async (partial: Auth, current?: string) => {
    if (partial.account?.mustChangePassword) return setStep({ kind: 'password', partial, current: current ?? '' });
    const list = partial.contexts ?? [];
    if (!list.length) { setStep({ kind: 'account' }); throw new Error('Your account has no context yet. Ask your compliance lead.'); }
    if (list.length > 1 && !partial.context) return setStep({ kind: 'context', partial });
    await complete({ ...partial, context: partial.context ?? list[0]!.id });
  };

  if (!step) return <Card title="Staff console"><p className="text-sm text-civic-neutral-500">Loading…</p></Card>;

  if (step.kind === 'account') {
    const submit = (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      const identifier = String(f.get('identifier') ?? '').trim(), password = String(f.get('password') ?? '');
      void run(async () => {
        const res = await fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier, password }) });
        const data = await res.json() as { token: string; account: Auth['account']; contexts: Auth['contexts']; message?: string };
        if (!res.ok) throw new Error(data.message || `HTTP ${res.status}`);
        await afterAccount({ session: data.token, account: data.account, contexts: data.contexts }, password);
      });
    };
    return (
      <Card title="Staff console" error={error}>
        <form onSubmit={submit} className="space-y-4" data-testid="account-login">
          <Field label="Email or badge number"><Input name="identifier" required autoComplete="username" /></Field>
          <Field label="Password"><Input name="password" type="password" required autoComplete="current-password" /></Field>
          <Button kind="primary" type="submit" disabled={busy} className="w-full">{busy ? 'Signing in…' : 'Sign in'}</Button>
          <Button data-testid="legacy-login" className="w-full" onClick={() => { setError(null); setStep({ kind: 'token' }); }}>Use a console token (legacy)</Button>
        </form>
      </Card>
    );
  }

  if (step.kind === 'password') {
    const submit = (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      const next = String(new FormData(e.currentTarget).get('next') ?? '');
      void run(async () => {
        await api('POST', '/api/auth/change-password', { currentPassword: step.current, newPassword: next }, step.partial);
        await afterAccount({ ...step.partial, account: { ...step.partial.account, mustChangePassword: false } });
      });
    };
    return (
      <Card title="Choose your password" error={error}>
        <form onSubmit={submit} className="space-y-4">
          <p className="text-sm text-civic-neutral-500">At least 12 characters.</p>
          <Field label="New password"><Input name="next" type="password" required minLength={12} autoComplete="new-password" /></Field>
          <Button kind="primary" type="submit" disabled={busy} className="w-full">Save</Button>
        </form>
      </Card>
    );
  }

  if (step.kind === 'context') {
    const submit = (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      const context = String(new FormData(e.currentTarget).get('context') ?? '');
      void run(() => afterAccount({ ...step.partial, context }));
    };
    return (
      <Card title="Where are you working?" error={error}>
        <form onSubmit={submit} className="space-y-4">
          <Field label="Council and branch">
            <Select name="context">{(step.partial.contexts ?? []).map((c) => <option key={c.id} value={c.id}>{c.councilName} · {c.branchName}</option>)}</Select>
          </Field>
          <Button kind="primary" type="submit" disabled={busy} className="w-full">Continue</Button>
        </form>
      </Card>
    );
  }

  if (step.kind === 'token') {
    const submit = (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      const partial: Auth = { token: String(new FormData(e.currentTarget).get('token') ?? '').trim() };
      void run(async () => {
        const dir = await api<Directory>('GET', '/api/console/directory', undefined, partial);
        if (mode === 'oidc') return complete(partial);
        setStep(dir.bootstrap ? { kind: 'bootstrap', partial } : { kind: 'pick', partial, dir });
      });
    };
    return (
      <Card title="Staff console" error={error}>
        <form onSubmit={submit} className="space-y-4" data-testid="token-login">
          <p className="text-sm text-civic-neutral-500">{mode === 'oidc' ? 'Use a console access token issued by your identity provider.' : 'Development sign-in · field-test console'}</p>
          <Field label={mode === 'oidc' ? 'OIDC access token' : 'Development console token'}><Input name="token" type="password" required autoComplete="off" /></Field>
          <Button kind="primary" type="submit" disabled={busy} className="w-full">Continue</Button>
          {accounts ? <Button className="w-full" onClick={() => { setError(null); setStep({ kind: 'account' }); }}>Sign in with an account</Button> : null}
        </form>
      </Card>
    );
  }

  if (step.kind === 'pick') {
    const submit = (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      const staffId = String(new FormData(e.currentTarget).get('staff') ?? '');
      void run(() => complete({ ...step.partial, staffId }));
    };
    return (
      <Card title="Who are you?" error={error}>
        <form onSubmit={submit} className="space-y-4" data-testid="roster-pick">
          <Field label="Staff member">
            <Select name="staff" required>{step.dir.staff.map((x) => <option key={x.id} value={x.id}>{x.name} · {ROLE_LABEL[x.role]}{x.team ? ` · team ${x.team}` : ''} ({x.id})</option>)}</Select>
          </Field>
          <Button kind="primary" type="submit" disabled={busy} className="w-full">Sign in</Button>
        </form>
      </Card>
    );
  }

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const body = Object.fromEntries(['id', 'name', 'role', 'team', 'branch'].map((k) => [k, String(f.get(k) ?? '')]));
    void run(async () => {
      await api('POST', '/api/console/staff', body, step.partial);
      setStep({ kind: 'pick', partial: step.partial, dir: await api<Directory>('GET', '/api/console/directory', undefined, step.partial) });
    });
  };
  return (
    <Card title="Set up the roster" error={error}>
      <form onSubmit={submit} className="space-y-4">
        <p className="text-sm text-civic-neutral-500">The roster is empty. Add the first manager (team supervisor or compliance lead); they then add everyone else under Roster.</p>
        <Field label="Staff number"><Input name="id" required /></Field>
        <Field label="Name"><Input name="name" required /></Field>
        <Field label="Role"><Select name="role"><option value="team_supervisor">Team supervisor</option><option value="compliance_lead">Compliance lead</option></Select></Field>
        <Field label="Team"><Input name="team" placeholder="Team (supervisors)" /></Field>
        <Field label="Branch"><Input name="branch" defaultValue="parking" /></Field>
        <Button kind="primary" type="submit" disabled={busy} className="w-full">Create</Button>
      </form>
    </Card>
  );
}

function Card({ title, error, children }: { title: string; error?: string | null; children: ReactNode }) {
  return (
    <div className="flex min-h-full items-center justify-center bg-civic-primary px-4 py-8">
      <div className="w-full max-w-md rounded-xl bg-civic-surface p-8 shadow-sm">
        <h1 className="mb-2 text-center font-display text-2xl font-bold text-civic-neutral-900">Plate<span className="text-civic-accent">Watch</span></h1>
        <p className="mb-6 text-center text-civic-neutral-500">{title}</p>
        {error ? <div className="mb-4"><Notice>{error}</Notice></div> : null}
        {children}
      </div>
    </div>
  );
}
