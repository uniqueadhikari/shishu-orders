import type { User } from 'firebase/auth';
import { Check, Loader2, LogOut, Plus, ShieldCheck, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  MAX_ADMIN_EMAILS,
  OWNER_EMAIL,
  isAuthorizedAdminEmail,
} from '../firebase/config';
import { getUserFriendlyError } from '../firebase/errors';
import { saveStoreSettings } from '../services/settings';
import type { CashFlowEntry, FabricItem, InventoryItem, Order, StoreSettings } from '../types/order';

interface SettingsPageProps {
  settings: StoreSettings;
  orders: Order[];
  inventory: InventoryItem[];
  fabrics?: FabricItem[];
  cashFlowEntries?: CashFlowEntry[];
  user: User;
  onSignOut: () => void;
  onNotify?: (text: string) => void;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function normalizeAdminList(emails: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of emails) {
    const clean = raw.trim().toLowerCase();
    if (!clean || clean === OWNER_EMAIL || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out.slice(0, MAX_ADMIN_EMAILS);
}

export function SettingsPage({
  settings,
  orders,
  inventory,
  fabrics = [],
  cashFlowEntries = [],
  user,
  onSignOut,
  onNotify,
}: SettingsPageProps) {
  const normalizedUserEmail = user.email?.trim().toLowerCase() ?? '';
  const canManageSettings = isAuthorizedAdminEmail(normalizedUserEmail, settings.partnerEmails);

  const [brandName, setBrandName] = useState(settings.brandName);
  const [currency, setCurrency] = useState(settings.currency);
  const [insideValleyRate, setInsideValleyRate] = useState(String(settings.insideValleyRate));
  const [outsideValleyRate, setOutsideValleyRate] = useState(String(settings.outsideValleyRate));
  const [otherRate, setOtherRate] = useState(String(settings.otherRate));
  const [adminEmails, setAdminEmails] = useState<string[]>(() =>
    normalizeAdminList(settings.partnerEmails)
  );
  const [adminInput, setAdminInput] = useState('');

  const [saving, setSaving] = useState(false);
  const [savedBanner, setSavedBanner] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setBrandName(settings.brandName);
    setCurrency(settings.currency);
    setInsideValleyRate(String(settings.insideValleyRate));
    setOutsideValleyRate(String(settings.outsideValleyRate));
    setOtherRate(String(settings.otherRate));
    setAdminEmails(normalizeAdminList(settings.partnerEmails));
  }, [settings]);

  const removingSelf =
    Boolean(normalizedUserEmail) &&
    normalizedUserEmail !== OWNER_EMAIL &&
    !adminEmails.includes(normalizedUserEmail) &&
    adminInput.trim().toLowerCase() !== normalizedUserEmail;

  async function persistAdminList(nextList: string[], actionLabel: string) {
    setSaving(true);
    setError(null);
    setSavedBanner(false);
    const insideNum = Number(insideValleyRate);
    const outsideNum = Number(outsideValleyRate);
    const otherNum = Number(otherRate);
    try {
      await saveStoreSettings(
        {
          brandName: brandName.trim() || settings.brandName,
          currency: currency.trim() || settings.currency,
          insideValleyRate:
            Number.isFinite(insideNum) && insideNum >= 0 ? insideNum : settings.insideValleyRate,
          outsideValleyRate:
            Number.isFinite(outsideNum) && outsideNum >= 0 ? outsideNum : settings.outsideValleyRate,
          otherRate: Number.isFinite(otherNum) && otherNum >= 0 ? otherNum : settings.otherRate,
          partnerEmails: nextList,
        },
        user,
        orders,
        inventory,
        fabrics,
        cashFlowEntries
      );
      setSavedBanner(true);
      onNotify?.(actionLabel);
    } catch (err) {
      setError(getUserFriendlyError(err, 'Could not update Admin List.'));
    } finally {
      setSaving(false);
    }
  }

  function handleAddAdminEmail() {
    setError(null);
    setSavedBanner(false);
    const candidate = adminInput.trim().toLowerCase();
    if (!candidate) return;

    if (candidate.length > 120 || !EMAIL_PATTERN.test(candidate)) {
      setError('Please enter a valid Google email address.');
      return;
    }
    if (candidate === OWNER_EMAIL) {
      setError(`${OWNER_EMAIL} is already the protected primary admin.`);
      setAdminInput('');
      return;
    }
    if (adminEmails.includes(candidate)) {
      setError(`${candidate} is already on the Admin List.`);
      setAdminInput('');
      return;
    }
    if (adminEmails.length >= MAX_ADMIN_EMAILS) {
      setError(`You can add up to ${MAX_ADMIN_EMAILS} additional admin emails.`);
      return;
    }

    const nextList = [...adminEmails, candidate];
    setAdminEmails(nextList);
    setAdminInput('');
    if (canManageSettings) {
      void persistAdminList(nextList, `Added ${candidate} to Admin List`);
    }
  }

  function handleRemoveAdminEmail(targetEmail: string) {
    setError(null);
    setSavedBanner(false);
    const nextList = adminEmails.filter((email) => email !== targetEmail);
    setAdminEmails(nextList);
    if (canManageSettings && targetEmail !== normalizedUserEmail) {
      void persistAdminList(nextList, `Removed ${targetEmail} from Admin List`);
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!canManageSettings) return;

    setError(null);
    setSavedBanner(false);

    let nextAdminList = [...adminEmails];
    const pendingCandidate = adminInput.trim().toLowerCase();
    if (pendingCandidate) {
      if (pendingCandidate.length > 120 || !EMAIL_PATTERN.test(pendingCandidate)) {
        setError('Please enter a valid Google email address.');
        return;
      }
      if (pendingCandidate !== OWNER_EMAIL && !nextAdminList.includes(pendingCandidate)) {
        if (nextAdminList.length >= MAX_ADMIN_EMAILS) {
          setError(`You can add up to ${MAX_ADMIN_EMAILS} additional admin emails.`);
          return;
        }
        nextAdminList.push(pendingCandidate);
      }
      setAdminEmails(nextAdminList);
      setAdminInput('');
    }

    setSaving(true);
    try {
      await saveStoreSettings(
        {
          brandName,
          currency,
          insideValleyRate: Number(insideValleyRate),
          outsideValleyRate: Number(outsideValleyRate),
          otherRate: Number(otherRate),
          partnerEmails: nextAdminList,
        },
        user,
        orders,
        inventory,
        fabrics,
        cashFlowEntries
      );
      setSavedBanner(true);
      onNotify?.('Studio settings and Admin List saved');
    } catch (err) {
      setError(getUserFriendlyError(err, 'Could not save settings.'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-[#8C877E]">
          Studio Defaults & Access
        </p>
        <h1 className="mt-1 text-3xl sm:text-4xl font-display font-semibold tracking-tight text-[#121211]">
          Settings
        </h1>
      </div>

      {error && (
        <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-sm font-medium text-rose-800">
          {error}
        </div>
      )}

      {savedBanner && (
        <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-sm font-medium text-emerald-900 flex items-center gap-2">
          <Check className="w-4 h-4 shrink-0" />
          <span>Settings updated and Admin List synced.</span>
        </div>
      )}

      <form onSubmit={handleSave} className="space-y-6">
        {/* Brand & Currency */}
        <section className="bg-white border border-[#E6E2D8] rounded-2xl p-5 sm:p-6 space-y-4">
          <h2 className="text-sm font-semibold text-[#121211]">Brand & Currency</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="brandName" className="block text-xs font-medium text-[#5C5852] mb-1.5">
                Brand name
              </label>
              <input
                id="brandName"
                type="text"
                maxLength={80}
                disabled={!canManageSettings}
                value={brandName}
                onChange={(e) => setBrandName(e.target.value)}
                className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none disabled:opacity-60 text-sm"
              />
            </div>

            <div>
              <label htmlFor="currency" className="block text-xs font-medium text-[#5C5852] mb-1.5">
                Currency symbol (NPR)
              </label>
              <input
                id="currency"
                type="text"
                maxLength={16}
                disabled={!canManageSettings}
                value={currency}
                onChange={(e) => setCurrency(e.target.value)}
                className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none disabled:opacity-60 text-sm"
              />
            </div>
          </div>
        </section>

        {/* Delivery Charges */}
        <section className="bg-white border border-[#E6E2D8] rounded-2xl p-5 sm:p-6 space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-[#121211]">Delivery Charges</h2>
            <p className="text-xs text-[#8C877E] mt-0.5">
              Changes apply immediately to new orders without affecting past order totals.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label htmlFor="rateInside" className="block text-xs font-medium text-[#5C5852] mb-1.5">
                Inside Valley ({currency})
              </label>
              <input
                id="rateInside"
                type="number"
                min="0"
                step="any"
                disabled={!canManageSettings}
                value={insideValleyRate}
                onChange={(e) => setInsideValleyRate(e.target.value)}
                className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none disabled:opacity-60 text-sm font-mono tabular-nums"
              />
            </div>

            <div>
              <label htmlFor="rateOutside" className="block text-xs font-medium text-[#5C5852] mb-1.5">
                Outside Valley ({currency})
              </label>
              <input
                id="rateOutside"
                type="number"
                min="0"
                step="any"
                disabled={!canManageSettings}
                value={outsideValleyRate}
                onChange={(e) => setOutsideValleyRate(e.target.value)}
                className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none disabled:opacity-60 text-sm font-mono tabular-nums"
              />
            </div>

            <div>
              <label htmlFor="rateOther" className="block text-xs font-medium text-[#5C5852] mb-1.5">
                Other ({currency})
              </label>
              <input
                id="rateOther"
                type="number"
                min="0"
                step="any"
                disabled={!canManageSettings}
                value={otherRate}
                onChange={(e) => setOtherRate(e.target.value)}
                className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none disabled:opacity-60 text-sm font-mono tabular-nums"
              />
            </div>
          </div>
        </section>

        {/* Admin Access List */}
        <section className="bg-white border border-[#E6E2D8] rounded-2xl p-5 sm:p-6 space-y-4">
          <div className="flex items-start gap-3">
            <ShieldCheck className="w-5 h-5 text-[#121211] shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-semibold text-[#121211]">Admin Access List</h2>
              <p className="text-xs text-[#5C5852] mt-0.5">
                Only verified Google accounts on this list can sign in, view, edit, and manage
                Shishu.clo orders, inventory, fabrics, photos, and cash flow. All other emails are
                restricted.
              </p>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border border-[#E6E2D8] bg-[#F7F5F0]">
              <div className="min-w-0">
                <p className="text-sm font-medium text-[#121211] truncate">{OWNER_EMAIL}</p>
                <p className="text-[11px] text-[#5C5852]">
                  Primary Owner · Protected admin (always allowed)
                </p>
              </div>
              {normalizedUserEmail === OWNER_EMAIL && (
                <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-white border border-[#DDD8CE] text-[#5C5852] shrink-0">
                  You
                </span>
              )}
            </div>

            {adminEmails.map((email) => (
              <div
                key={email}
                className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5]"
              >
                <div className="min-w-0 flex items-center gap-2">
                  <p className="text-sm font-medium text-[#121211] truncate">{email}</p>
                  {normalizedUserEmail === email && (
                    <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-white border border-[#DDD8CE] text-[#5C5852] shrink-0">
                      You
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  disabled={!canManageSettings || saving}
                  onClick={() => handleRemoveAdminEmail(email)}
                  className="min-h-[34px] px-2.5 py-1 rounded-lg border border-[#DDD8CE] bg-white hover:bg-rose-50 hover:border-rose-200 hover:text-rose-700 text-xs font-medium text-[#5C5852] inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 shrink-0"
                  aria-label={`Remove ${email} from admin list`}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Remove</span>
                </button>
              </div>
            ))}
          </div>

          <div className="flex flex-col sm:flex-row gap-2">
            <input
              id="adminEmailInput"
              type="email"
              maxLength={120}
              disabled={!canManageSettings || saving || adminEmails.length >= MAX_ADMIN_EMAILS}
              value={adminInput}
              onChange={(e) => setAdminInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleAddAdminEmail();
                }
              }}
              placeholder="Add admin Google email (e.g. partner@gmail.com)"
              className="flex-1 min-h-[44px] px-3.5 py-2 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none disabled:opacity-60 text-sm"
            />
            <button
              type="button"
              disabled={!canManageSettings || saving || !adminInput.trim() || adminEmails.length >= MAX_ADMIN_EMAILS}
              onClick={handleAddAdminEmail}
              className="min-h-[44px] px-4 py-2 rounded-xl border border-[#DDD8CE] bg-white hover:bg-[#F7F5F0] disabled:opacity-50 text-sm font-medium text-[#121211] inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Add Admin</span>
            </button>
          </div>

          <p className="text-[11px] text-[#8C877E]">
            Click <span className="font-medium text-[#5C5852]">Save Settings</span> below after adding or removing emails to apply access changes immediately.
          </p>

          {removingSelf && (
            <div className="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-xs font-medium text-amber-900">
              Your account ({normalizedUserEmail}) is currently removed from the list above. Saving
              settings will immediately revoke your own access.
            </div>
          )}
        </section>

        {canManageSettings && (
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="min-h-[46px] px-6 py-2.5 rounded-xl bg-[#121211] text-[#F7F5F0] text-sm font-medium hover:bg-[#272624] disabled:opacity-60 transition-colors inline-flex items-center gap-2 cursor-pointer"
            >
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{saving ? 'Saving Settings...' : 'Save Settings'}</span>
            </button>
          </div>
        )}
      </form>

      {/* Account Session */}
      <section className="bg-white border border-[#E6E2D8] rounded-2xl p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-xs text-[#8C877E]">Signed-in Google Account</p>
          <p className="text-sm font-medium text-[#121211] mt-0.5">{user.email}</p>
        </div>

        <button
          type="button"
          onClick={onSignOut}
          className="min-h-[42px] px-4 py-2 rounded-xl border border-[#DDD8CE] bg-white hover:bg-[#F7F5F0] text-sm font-medium text-[#121211] inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
        >
          <LogOut className="w-4 h-4" />
          <span>Sign Out</span>
        </button>
      </section>
    </div>
  );
}
