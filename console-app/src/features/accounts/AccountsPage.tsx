import { useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, inputClass } from '../../components/form';
import { stamp, useToast } from '../../components/ui';
import { api, pinnedApi } from '../../lib/api';
import { useAuth } from '../auth/auth-context';
import type { DutyRow } from '../duty/dutyLogic';
import { PersonTrail } from '../audit/PersonTrail';
import {
  ROLE_CHOICES, contextName, grantChanges, groupAccounts, headline, newAccountBody, newAccountProblem, passwordState, pinState, roleBadge, roleLabel,
  type Account, type Ctx, type NewAccount,
} from './accountsLogic';

type Confirm = 'password' | 'pin' | 'disable' | null;
type Temp = { title: string; password: string };
const BLANK: NewAccount = { name: '', email: '', badgeNumber: '', role: 'OFFICER', team: '', contextIds: [] };

/**
 * Accounts, for the compliance lead (D18, D33, D51), laid out as the CommandMAPS Directory: the
 * directory on the right (search, Management / Supervisors / Officers), the chosen account on the
 * left with its details and actions, and New account in the same place. A temporary password is
 * shown once, in the page, for the lead to hand over.
 */
export default function AccountsPage() {
  const { auth } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState<NewAccount>(BLANK);
  const [created, setCreated] = useState<{ account: Account; password: string } | null>(null);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [temp, setTemp] = useState<Temp | null>(null);
  const [branches, setBranches] = useState<Set<string> | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const q = useQuery({ queryKey: ['accounts', 'directory'], refetchInterval: 30_000, queryFn: () => api<{ accounts: Account[]; contexts: Ctx[] }>('GET', '/api/accounts') });
  const duty = useQuery({ queryKey: ['duty'], refetchInterval: 10_000, queryFn: async () => (await api<{ staff: DutyRow[] }>('GET', '/api/console/duty')).staff });
  const accounts = q.data?.accounts ?? [];
  const contexts = q.data?.contexts ?? [];
  const selected = accounts.find((a) => a.id === selectedId) ?? null;
  const dutyOf = (a: Account) => (duty.data ?? []).find((d) => d.hasAccount && (a.badgeNumber ? d.officerNumber === a.badgeNumber : d.name === a.name));
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['audit'] }); return qc.invalidateQueries({ queryKey: ['accounts'] }); };

  const reset = () => { setConfirm(null); setTemp(null); setBranches(null); setError(''); };
  const choose = (id: string) => { setSelectedId(id); setCreating(false); setCreated(null); reset(); };
  const openNew = () => {
    setCreating(true); setCreated(null); setSelectedId(null); reset();
    setForm({ ...BLANK, contextIds: contexts.length === 1 ? [contexts[0]!.id] : [] });
  };
  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setError('');
    try { await fn(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
    void refresh();
  };

  const create = () => {
    const problem = newAccountProblem(form);
    if (problem) { setError(problem); return; }
    void run(async () => {
      const out = await api<{ account: Account; temporaryPassword: string }>('POST', '/api/accounts', newAccountBody(form));
      setCreated({ account: out.account, password: out.temporaryPassword });
    });
  };
  const act = (a: Account, what: Exclude<Confirm, null>) => void run(async () => {
    if (what === 'password') {
      const out = await api<{ temporaryPassword: string }>('POST', `/api/accounts/${a.id}/reset-password`);
      setTemp({ title: 'Password reset · temporary password', password: out.temporaryPassword });
    } else if (what === 'pin') {
      await api('POST', `/api/accounts/${a.id}/reset-pin`);
      toast(`PIN reset. ${a.name} sets a new one at the next sign-in.`);
    } else {
      await api('POST', `/api/accounts/${a.id}/active`, { active: false });
      toast(`${a.name} disabled. Their sessions have ended.`);
    }
    setConfirm(null);
  });
  const enable = (a: Account) => void run(async () => { await api('POST', `/api/accounts/${a.id}/active`, { active: true }); toast(`${a.name} enabled.`); });
  const saveBranches = (a: Account, want: Set<string>) => void run(async () => {
    if (!want.size) throw new Error('Keep at least one branch. Disable the account instead.');
    const { add, revoke } = grantChanges(a.grants, want);
    const call = pinnedApi();
    for (const id of add) await call('POST', `/api/accounts/${a.id}/grants`, { contextId: id });
    for (const g of revoke) await call('POST', `/api/accounts/${a.id}/grants/${g.id}/revoke`);
    setBranches(null);
    toast('Branches saved.');
  });

  const groups = groupAccounts(accounts, search);
  // The server refuses disabling your own account; the button is not offered for it.
  const selfId = typeof auth?.account?.id === 'string' ? auth.account.id : null;

  return (
    <div className="flex h-full flex-col lg:flex-row" data-testid="page-accounts">
      <div className="min-h-[300px] flex-1 overflow-y-auto bg-civic-neutral-50 lg:min-h-0">
        {creating ? (
          <div className="mx-auto max-w-2xl p-6" data-testid="account-new">
            <PaneHead title="New account" onClose={() => { setCreating(false); setCreated(null); setError(''); }} close={created ? 'Close' : 'Cancel'} />
            {created ? (
              <div className="space-y-4 rounded-xl border border-civic-neutral-200 bg-civic-surface p-6 text-center">
                <h3 className="font-display text-lg font-semibold">Account created</h3>
                <p className="text-civic-neutral-600">{created.account.name} can now sign in.</p>
                <TempPassword title="Temporary password" password={created.password} />
                <Button kind="primary" data-testid="account-new-done" onClick={() => choose(created.account.id)}>Done</Button>
              </div>
            ) : (
              <div className="space-y-4 rounded-xl border border-civic-neutral-200 bg-civic-surface p-6">
                <div className="grid gap-4 sm:grid-cols-2">
                  <FormField label="Name"><input className={inputClass} data-testid="account-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Jane Doe" /></FormField>
                  <FormField label="Officer number"><input className={inputClass} data-testid="account-badge" inputMode="numeric" value={form.badgeNumber} onChange={(e) => setForm({ ...form, badgeNumber: e.target.value })} placeholder={form.role === 'OFFICER' ? 'e.g. 4471' : 'Officers only'} /></FormField>
                  <FormField label="Email"><input className={inputClass} data-testid="account-email" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="Government email" /></FormField>
                  <FormField label="Role">
                    <select className={inputClass} data-testid="account-role" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as NewAccount['role'] })}>
                      {ROLE_CHOICES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                    </select>
                  </FormField>
                  <FormField label="Team"><input className={inputClass} data-testid="account-team" value={form.team} onChange={(e) => setForm({ ...form, team: e.target.value })} placeholder="Optional" /></FormField>
                  <FormField label="Branch">
                    <BranchPicks contexts={contexts} picked={new Set(form.contextIds)} onChange={(s) => setForm({ ...form, contextIds: [...s] })} />
                  </FormField>
                </div>
                <ErrorLine error={error} />
                <Button kind="primary" className="w-full" data-testid="account-create" disabled={busy} onClick={create}>{busy ? 'Creating…' : 'Create account'}</Button>
              </div>
            )}
          </div>
        ) : selected ? (
          <div className="mx-auto max-w-3xl p-6" data-testid="account-detail">
            <PaneHead title="Account" onClose={() => { setSelectedId(null); reset(); }} close="Close" />
            <div className="space-y-4 rounded-xl border border-civic-neutral-200 bg-civic-surface p-6">
              <div className="flex items-center gap-4">
                <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-civic-primary/10 text-2xl font-bold text-civic-primary">{selected.name.charAt(0).toUpperCase()}</div>
                <div className="min-w-0">
                  <h3 className="font-display text-lg font-semibold" data-testid="account-headline">
                    {headline(selected).number ? <>OFFICER <span className="whitespace-nowrap font-mono">{headline(selected).number}</span> / </> : null}{selected.name}
                  </h3>
                  <p className="text-xs text-civic-neutral-500">{roleLabel(selected)}</p>
                </div>
                <span className="ml-auto"><DutyChip d={dutyOf(selected)} active={selected.active} large /></span>
              </div>
              {temp ? <TempPassword title={temp.title} password={temp.password} onDismiss={() => setTemp(null)} /> : null}
              <ErrorLine error={error} />
              <div className="grid grid-cols-2 gap-4 border-t border-civic-neutral-200 pt-4">
                <DetailField label="Email" value={<span className="whitespace-nowrap">{selected.email}</span>} />
                <DetailField label="Officer number" value={<span className="font-mono">{selected.badgeNumber || '—'}</span>} />
                <DetailField label="Role" value={roleLabel(selected)} />
                <DetailField label="Team" value={selected.team || '—'} />
                <DetailField label="Status" value={selected.active ? 'Active' : 'Disabled'} testId="account-status" />
                <DetailField label="Last email sign-in" value={<span className="whitespace-nowrap">{stamp(selected.lastEmailSignInAt)}</span>} />
                <DetailField label="Password" value={passwordState(selected)} testId="account-password" />
                <DetailField label="Handset PIN" value={pinState(selected)} testId="account-pin" />
                <div className="col-span-2">
                  <DetailField label="Branches" value={selected.grants.length ? selected.grants.map((g) => contextName(contexts, g.contextId)).join(', ') : 'None'} testId="account-branches" />
                </div>
              </div>

              {branches ? (
                <div className="space-y-3 rounded-lg border border-civic-neutral-200 p-4" data-testid="account-branches-edit">
                  <p className="text-sm font-semibold">Branches {selected.name} can sign in to</p>
                  <BranchPicks contexts={contexts} picked={branches} onChange={setBranches} />
                  <div className="flex gap-2">
                    <Button kind="primary" className="flex-1" data-testid="account-branches-save" disabled={busy} onClick={() => saveBranches(selected, branches)}>Save</Button>
                    <Button className="flex-1" onClick={() => { setBranches(null); setError(''); }}>Cancel</Button>
                  </div>
                </div>
              ) : confirm ? (
                <ConfirmBox
                  title={confirm === 'password' ? 'Confirm password reset' : confirm === 'pin' ? 'Confirm PIN reset' : 'Confirm disable'}
                  text={confirm === 'password' ? `A new temporary password for ${selected.name}. The current one stops working now, and they are signed out everywhere.`
                    : confirm === 'pin' ? `${selected.name}'s handset PIN is cleared and they are signed out. They sign in with email and set a new PIN.`
                    : `${selected.name} is signed out everywhere and cannot sign in until enabled again.`}
                  action={confirm === 'password' ? 'Reset password' : confirm === 'pin' ? 'Reset PIN' : 'Disable'}
                  busy={busy}
                  onConfirm={() => act(selected, confirm)}
                  onCancel={() => setConfirm(null)}
                />
              ) : (
                <div className="flex flex-wrap gap-2 border-t border-civic-neutral-200 pt-4">
                  <Button data-testid="account-reset-password" disabled={!selected.active} onClick={() => { reset(); setConfirm('password'); }}>Reset password…</Button>
                  {selected.pinSet ? <Button data-testid="account-reset-pin" onClick={() => { reset(); setConfirm('pin'); }}>Reset PIN…</Button> : null}
                  <Button data-testid="account-branches-open" onClick={() => { reset(); setBranches(new Set(selected.grants.map((g) => g.contextId))); }}>Branches…</Button>
                  {selected.active
                    ? selected.id !== selfId ? <Button kind="danger" data-testid="account-disable" onClick={() => { reset(); setConfirm('disable'); }}>Disable…</Button> : null
                    : <Button kind="primary" data-testid="account-enable" disabled={busy} onClick={() => enable(selected)}>Enable</Button>}
                </div>
              )}
              <PersonTrail path={`/api/console/accounts/${encodeURIComponent(selected.id)}/audit`} />
            </div>
          </div>
        ) : (
          <div className="flex h-full flex-col items-center justify-center p-8 text-center">
            <h2 className="mb-1 text-xl font-semibold text-civic-neutral-700">Accounts</h2>
            <p className="text-sm text-civic-neutral-400">Choose an account in the directory.</p>
          </div>
        )}
      </div>

      <div className="flex w-full flex-col overflow-y-auto border-civic-neutral-200 bg-civic-surface lg:w-96 lg:border-l">
        <div className="sticky top-0 z-10 border-b border-civic-neutral-200 bg-civic-surface p-4">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-sm font-semibold uppercase tracking-wide text-civic-neutral-600">Directory · {accounts.filter((a) => a.active).length} active</h3>
            <button type="button" data-testid="account-new-open" onClick={openNew} className="rounded-lg bg-civic-primary px-3 py-1.5 text-xs text-white hover:bg-civic-primary-light">+ New account</button>
          </div>
          <input className={`${inputClass} text-sm`} data-testid="accounts-search" placeholder="Search by name, number, email, team…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <div className="flex-1 overflow-y-auto">
          {q.error ? <p className="p-4 text-sm text-status-emergency">{(q.error as Error).message}</p> : q.isLoading ? <p className="py-8 text-center text-sm text-civic-neutral-400">Loading…</p> : (
            <>
              {groups.map((g) => (
                <div key={g.label} className="px-4 pb-1 pt-3">
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-civic-neutral-400">{g.label}</p>
                  <div className="space-y-1.5">
                    {g.items.map((a) => (
                      <button
                        key={a.id}
                        type="button"
                        data-account-card={a.badgeNumber ?? a.email}
                        onClick={() => choose(a.id)}
                        className={`w-full rounded-lg px-3 py-2 text-left transition ${a.id === selectedId ? 'border border-civic-primary/30 bg-civic-primary/5 ring-1 ring-civic-primary/30' : 'border border-transparent bg-civic-neutral-50 hover:bg-civic-neutral-100'} ${a.active ? '' : 'opacity-60'}`}
                      >
                        <div className="flex items-center justify-between">
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium">{a.name}</p>
                            <p className="truncate text-xs text-civic-neutral-500">{a.badgeNumber ? <span className="font-mono">{a.badgeNumber}</span> : null}{a.badgeNumber && a.team ? ' · ' : null}{a.team ?? (a.badgeNumber ? null : 'No team')}</p>
                          </div>
                          <div className="ml-2 flex shrink-0 flex-col items-end gap-1">
                            <DutyChip d={dutyOf(a)} active={a.active} />
                            <span className="text-[10px] uppercase text-civic-neutral-400">{roleBadge(a)}</span>
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              ))}
              {!groups.length ? <p className="py-8 text-center text-sm text-civic-neutral-400">{search ? 'No results found' : 'No accounts yet'}</p> : null}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/** As the Directory card's ONLINE: live duty in capitals; disabled accounts say so. Nothing when off. */
function DutyChip({ d, active, large = false }: { d: DutyRow | undefined; active: boolean; large?: boolean }) {
  const size = large ? 'text-xs rounded-md px-2 py-1 ring-1' : 'text-[11px]';
  if (!active) return <span className={`${size} font-extrabold uppercase tracking-wider text-civic-neutral-400 ring-civic-neutral-200`}>Disabled</span>;
  if (d?.code === 'code2') return <span className={`${size} font-extrabold uppercase tracking-wider text-status-active ${large ? 'bg-status-active/10 ring-status-active/30' : ''}`}>Code 2</span>;
  if (d?.code === 'code26') return <span className={`${size} font-extrabold uppercase tracking-wider text-status-pending ${large ? 'bg-status-pending/10 ring-status-pending/30' : ''}`}>Code 26</span>;
  return null;
}

function PaneHead({ title, onClose, close }: { title: string; onClose: () => void; close: string }) {
  return (
    <div className="mb-6 flex items-center justify-between">
      <h2 className="font-display text-xl font-bold text-civic-neutral-800">{title}</h2>
      <button type="button" onClick={onClose} className="rounded-lg border border-civic-neutral-200 px-3 py-1.5 text-sm text-civic-neutral-500 hover:text-civic-neutral-700">{close}</button>
    </div>
  );
}

function DetailField({ label, value, testId }: { label: string; value: ReactNode; testId?: string }) {
  return (
    <div>
      <p className="mb-0.5 text-xs text-civic-neutral-400">{label}</p>
      <p className="text-sm font-medium text-civic-neutral-700" data-testid={testId}>{value}</p>
    </div>
  );
}

function FormField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-civic-neutral-500">{label}</span>
      {children}
    </label>
  );
}

function BranchPicks({ contexts, picked, onChange }: { contexts: Ctx[]; picked: Set<string>; onChange: (s: Set<string>) => void }) {
  return (
    <div className="space-y-1.5" data-testid="account-branch-picks">
      {contexts.map((c) => (
        <label key={c.id} className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={picked.has(c.id)}
            onChange={(e) => { const s = new Set(picked); if (e.target.checked) s.add(c.id); else s.delete(c.id); onChange(s); }}
          />
          <span className="whitespace-nowrap">{c.councilName} · {c.branchName}</span>
        </label>
      ))}
    </div>
  );
}

/** Shown once: the lead hands it over; it must be changed at the next sign-in (D33). */
function TempPassword({ title, password, onDismiss }: { title: string; password: string; onDismiss?: () => void }) {
  return (
    <div className="mx-auto max-w-sm rounded-lg border border-status-alert/30 bg-status-alert/10 p-4 text-left" data-testid="account-temp">
      <div className="flex items-start justify-between">
        <p className="mb-1 text-xs font-semibold uppercase text-status-alert">{title}</p>
        {onDismiss ? <button type="button" aria-label="Dismiss" className="ml-3 text-status-alert" onClick={onDismiss}>✕</button> : null}
      </div>
      <p className="select-all whitespace-nowrap font-mono text-lg text-civic-neutral-900" data-testid="account-temp-password">{password}</p>
      <p className="mt-2 text-xs text-status-alert">Share securely. It must be changed at the next sign-in.</p>
    </div>
  );
}

function ConfirmBox({ title, text, action, busy, onConfirm, onCancel }: { title: string; text: string; action: string; busy: boolean; onConfirm: () => void; onCancel: () => void }) {
  return (
    <div className="space-y-3 rounded-lg border border-status-emergency/30 bg-status-emergency/10 p-4" data-testid="account-confirm">
      <div>
        <p className="text-sm font-semibold text-status-emergency">{title}</p>
        <p className="mt-1 text-xs text-status-emergency">{text}</p>
      </div>
      <div className="flex gap-2">
        <Button kind="danger" className="flex-1" data-testid="account-confirm-yes" disabled={busy} onClick={onConfirm}>{busy ? 'Working…' : action}</Button>
        <Button className="flex-1" disabled={busy} onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  );
}

const ErrorLine = ({ error }: { error: string }) =>
  error ? <div className="rounded border border-status-emergency/30 bg-status-emergency/10 px-3 py-2 text-sm text-status-emergency" role="alert">{error}</div> : null;
