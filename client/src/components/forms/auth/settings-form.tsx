import { useState, type KeyboardEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowUpRight, Check, Laptop, Moon, Plus, Sun, X } from 'lucide-react';
import { toast } from '@/lib/toast';
import { getApiErrorMessage } from '@/api/client';

import {
  useAccountUsageQuery,
  useCurrentUserQuery,
  useDefaultDoNotPlayQuery,
  useDeleteAccountMutation,
  useUpdateDefaultDoNotPlayMutation,
  useUpdatePasswordMutation,
  useUpdateProfileMutation,
  type AccountRole,
  type DoNotPlayList,
  type UpdatePasswordInput,
} from '@/api';
import { useToastPosition, type ToastPosition } from '@/hooks/use-toast-position';
import { useBrowserNotifications } from '@/hooks/use-browser-notifications';
import { cn } from '@/lib/utils';
import { hasModeratorsFeature } from '@/lib/feature-flags';
import { buildProfileUpdate, isEmailChange } from '@/lib/profile-update';
import {
  addArtistToDoNotPlay,
  addTrackToDoNotPlay,
  cloneDoNotPlay,
  countDoNotPlayItems,
  EMPTY_DO_NOT_PLAY,
  parseDoNotPlayTrackInput,
} from '@/lib/room-guardrails';
import { formatMonthlyPrice, formatResetCountdown, getQuotaIndicatorClass } from '@/lib/usage-calculator';
import { useTheme } from '@/components/theme/theme-provider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import { Switch } from '@/components/ui/switch';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from '@/components/ui/alert-dialog';

type Section = 'account' | 'usage' | 'security' | 'appearance';
type ProfileErrors = { username?: string; email?: string; profilePassword?: string };
type PasswordErrors = { currentPassword?: string; newPassword?: string; confirmPassword?: string };

const sections: { id: Section; label: string }[] = [
  { id: 'account', label: 'Account' },
  { id: 'usage', label: 'Plan & Usage' },
  { id: 'security', label: 'Security' },
  { id: 'appearance', label: 'Appearance' },
];
const toastPositions: { value: ToastPosition; label: string }[] = [
  { value: 'top-left', label: 'Top left' }, { value: 'top-center', label: 'Top center' }, { value: 'top-right', label: 'Top right' },
  { value: 'bottom-left', label: 'Bottom left' }, { value: 'bottom-center', label: 'Bottom center' }, { value: 'bottom-right', label: 'Bottom right' },
];

export function SettingsForm() {
  const [section, setSection] = useState<Section>('account');
  const { data: userData, isLoading } = useCurrentUserQuery();
  const { data: usageData, isLoading: isUsageLoading } = useAccountUsageQuery('30d', {
    enabled: section === 'usage' && Boolean(userData?.user._id),
  });
  const usage = usageData?.usage;
  const defaultDnpQuery = useDefaultDoNotPlayQuery({
    enabled: section === 'account' && Boolean(userData?.user._id),
  });
  const updateDefaultDoNotPlay = useUpdateDefaultDoNotPlayMutation();
  const updateProfile = useUpdateProfileMutation();
  const updatePassword = useUpdatePasswordMutation();
  const deleteAccount = useDeleteAccountMutation();
  const navigate = useNavigate();
  const { theme, setTheme } = useTheme();
  const { position, setPosition } = useToastPosition();
  const browserNotifications = useBrowserNotifications();
  const [username, setUsername] = useState<string | null>(null);
  const [email, setEmail] = useState<string | null>(null);
  const [accountRole, setAccountRole] = useState<AccountRole | null>(null);
  const [profileErrors, setProfileErrors] = useState<ProfileErrors>({});
  const [profilePassword, setProfilePassword] = useState('');
  const [draftDoNotPlay, setDraftDoNotPlay] = useState<DoNotPlayList | null>(null);
  const [dnpEntryType, setDnpEntryType] = useState<'artist' | 'track'>('artist');
  const [dnpInput, setDnpInput] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordErrors, setPasswordErrors] = useState<PasswordErrors>({});
  const [deleteConfirmText, setDeleteConfirmText] = useState('');

  const usernameValue = username ?? userData?.user.username ?? '';
  const emailValue = email ?? userData?.user.email ?? '';
  const modsEnabled = hasModeratorsFeature(userData?.user);
  const savedRole: AccountRole = userData?.user.accountRole ?? 'dj';
  const roleValue: AccountRole = accountRole ?? savedRole;
  const hasProfileChanges =
    usernameValue !== (userData?.user.username ?? '') ||
    emailValue !== (userData?.user.email ?? '') ||
    (modsEnabled && roleValue !== savedRole);
  const emailChanged = isEmailChange(emailValue, userData?.user.email ?? '');

  const savedDoNotPlay =
    defaultDnpQuery.data?.doNotPlay ??
    userData?.user.defaultDoNotPlay ??
    EMPTY_DO_NOT_PLAY;
  const doNotPlayValue = draftDoNotPlay ?? savedDoNotPlay;
  const doNotPlayCount = countDoNotPlayItems(doNotPlayValue);
  const hasDoNotPlayChanges =
    draftDoNotPlay !== null &&
    JSON.stringify(draftDoNotPlay) !== JSON.stringify(savedDoNotPlay);

  function handleAddDefaultDnp() {
    const trimmed = dnpInput.trim();
    if (!trimmed) return;
    const base = cloneDoNotPlay(doNotPlayValue);
    if (dnpEntryType === 'artist') {
      setDraftDoNotPlay(addArtistToDoNotPlay(base, trimmed));
    } else {
      const parsed = parseDoNotPlayTrackInput(trimmed);
      if (parsed) {
        setDraftDoNotPlay(addTrackToDoNotPlay(base, parsed));
      }
    }
    setDnpInput('');
  }

  function handleDefaultDnpKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter') {
      event.preventDefault();
      handleAddDefaultDnp();
    }
  }

  async function handleSaveDefaultDnp() {
    try {
      await updateDefaultDoNotPlay.mutateAsync(doNotPlayValue);
      setDraftDoNotPlay(null);
      toast.success('Default Do Not Play list saved', {
        description: 'You can apply these defaults whenever you create or edit a room.',
      });
    } catch (error) {
      toast.error('Could not save Default Do Not Play list', {
        description: getApiErrorMessage(error, 'Your changes were not saved. Please try again.'),
      });
    }
  }

  async function handleProfileSubmit(event: React.FormEvent) {
    event.preventDefault();
    const errors: ProfileErrors = {};
    if (usernameValue.length < 2) errors.username = 'Username must be at least 2 characters';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailValue)) errors.email = 'Please enter a valid email';
    if (emailChanged && !profilePassword) errors.profilePassword = 'Enter your current password to change your email';
    setProfileErrors(errors);
    if (Object.keys(errors).length) return;
    try {
      const payload = buildProfileUpdate({ username: usernameValue, email: emailValue, currentPassword: profilePassword }, userData?.user.email ?? '');
      if (modsEnabled && roleValue !== savedRole) {
        payload.accountRole = roleValue;
      }
      await updateProfile.mutateAsync(payload);
      setProfilePassword('');
      setAccountRole(null);
      toast.success('Account Updated!', {
        description: 'Your profile changes have been saved.',
      });
    } catch (error) {
      console.error("There was an error updating a user's profile:", error);
      toast.error("Oops. Couldn't update your profile.", {
        description: getApiErrorMessage(error, 'Your changes were not saved. Please try again.'),
      });
    }
  }

  async function handlePasswordSubmit(event: React.FormEvent) {
    event.preventDefault();
    const errors: PasswordErrors = {};
    if (!currentPassword) errors.currentPassword = 'Current password is required';
    if (newPassword.length < 8) errors.newPassword = 'New password must be at least 8 characters';
    if (!confirmPassword) errors.confirmPassword = 'Please confirm your new password';
    else if (newPassword !== confirmPassword) errors.confirmPassword = 'Passwords do not match';
    setPasswordErrors(errors);
    if (Object.keys(errors).length) return;
    try {
      await updatePassword.mutateAsync({ currentPassword, newPassword } as UpdatePasswordInput);
      setCurrentPassword(''); setNewPassword(''); setConfirmPassword('');
      toast.success('Password Updated!', {
        description: 'Your new password is ready to use the next time you sign in.',
      });
    } catch (error) {
      console.error("There was an error updating a user's password:", error);
      toast.error("Oops. Couldn't update password.", {
        description: getApiErrorMessage(error, 'Check your current password and try again. Your password has not changed.'),
      });
    }
  }

  async function handleDeleteAccount() {
    if (deleteConfirmText !== 'DELETE') return;
    try {
      await deleteAccount.mutateAsync();
      toast.success('Account Deleted.', {
        description: 'Your account has been removed and you have been signed out.',
      });
      navigate('/login', { replace: true });
    } catch (error) {
      console.error("There was an error deleting the user's account:", error);
      toast.error("Oops. Couldn't delete your account.", {
        description: getApiErrorMessage(error, 'Your account is still active. Please try again.'),
      });
    }
  }

  return (
    <div className="overflow-hidden rounded-xl border bg-card shadow-sm">
      <nav className="flex gap-1 overflow-x-auto border-b px-4 pt-3 sm:px-7" aria-label="Settings sections">
        {sections.map((item) => <button key={item.id} type="button" onClick={() => setSection(item.id)} className={cn('relative rounded-t-md px-3 py-3 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground', section === item.id && 'text-foreground after:absolute after:inset-x-2 after:bottom-0 after:h-0.5 after:rounded-full after:bg-foreground')}>{item.label}</button>)}
      </nav>

      {section === 'account' && <SettingsSection title="Account" description="Update the details connected to your Sway account.">
        <form onSubmit={handleProfileSubmit} className="grid gap-5 md:grid-cols-[220px_1fr]">
          <FieldCopy title="Profile information" description="This is how your account is identified across Sway." />
          <div className="space-y-4">{isLoading ? <div className="h-24 animate-pulse rounded-lg bg-muted" /> : <>
            <TextField id="username" label="Username" value={usernameValue} error={profileErrors.username} onChange={(value) => { setUsername(value); setProfileErrors((old) => ({ ...old, username: undefined })); }} />
            <TextField id="email" label="Email address" type="email" value={emailValue} error={profileErrors.email} onChange={(value) => { setEmail(value); setProfileErrors((old) => ({ ...old, email: undefined })); }} />
            {emailChanged && <TextField id="profilePassword" label="Current password" type="password" value={profilePassword} error={profileErrors.profilePassword} onChange={(value) => { setProfilePassword(value); setProfileErrors((old) => ({ ...old, profilePassword: undefined })); }} />}
            {modsEnabled && (
              <div className="space-y-1.5">
                <Label>Account type</Label>
                <div className="grid grid-cols-2 gap-2">
                  {([
                    { value: 'dj', label: 'DJ / Host', desc: 'Full dashboard & host rooms' },
                    { value: 'moderator', label: 'Moderator', desc: 'Simplified booth dashboard' },
                  ] as const).map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      onClick={() => setAccountRole(option.value)}
                      className={cn(
                        'flex flex-col items-start rounded-lg border px-3 py-2 text-left transition-colors',
                        roleValue === option.value
                          ? 'border-foreground bg-muted/60 text-foreground'
                          : 'border-border text-muted-foreground hover:bg-muted/30'
                      )}
                    >
                      <span className="text-xs font-medium text-foreground">{option.label}</span>
                      <span className="text-[11px] text-muted-foreground">{option.desc}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            <Button type="submit" disabled={!hasProfileChanges || updateProfile.isPending}>{updateProfile.isPending ? 'Saving…' : 'Save changes'}</Button>
          </>}</div>
        </form>

        <div className="mt-8 grid gap-5 border-t pt-8 md:grid-cols-[220px_1fr]">
          <FieldCopy
            title="Default Do Not Play List"
            description="Reusable blocked artists and songs you can apply to new rooms in one click."
          />
          <div className="space-y-3 rounded-lg border bg-muted/20 p-4">
            {defaultDnpQuery.isLoading && !userData?.user.defaultDoNotPlay ? (
              <div className="h-20 animate-pulse rounded-md bg-muted" />
            ) : (
              <>
                <div className="flex items-center gap-1.5">
                  <div className="inline-flex shrink-0 rounded-md border bg-background p-0.5 text-xs">
                    <button
                      type="button"
                      onClick={() => setDnpEntryType('artist')}
                      className={cn(
                        'rounded px-2 py-1 transition-colors',
                        dnpEntryType === 'artist'
                          ? 'bg-muted font-medium text-foreground'
                          : 'text-muted-foreground hover:text-foreground'
                      )}
                    >
                      Artist
                    </button>
                    <button
                      type="button"
                      onClick={() => setDnpEntryType('track')}
                      className={cn(
                        'rounded px-2 py-1 transition-colors',
                        dnpEntryType === 'track'
                          ? 'bg-muted font-medium text-foreground'
                          : 'text-muted-foreground hover:text-foreground'
                      )}
                    >
                      Song
                    </button>
                  </div>
                  <Input
                    type="text"
                    value={dnpInput}
                    onChange={(event) => setDnpInput(event.target.value)}
                    onKeyDown={handleDefaultDnpKeyDown}
                    placeholder={
                      dnpEntryType === 'artist'
                        ? 'Artist name'
                        : 'Song - Artist or title'
                    }
                    aria-label={
                      dnpEntryType === 'artist'
                        ? 'Add artist to Default Do Not Play list'
                        : 'Add song to Default Do Not Play list'
                    }
                    className="h-9 flex-1 text-sm"
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={handleAddDefaultDnp}
                    disabled={!dnpInput.trim()}
                    className="h-9 shrink-0 px-2.5"
                  >
                    <Plus className="size-3.5" />
                    <span>Add</span>
                  </Button>
                </div>

                {doNotPlayCount === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    No default blocked artists or songs yet.
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {doNotPlayValue.artists.map((artist) => (
                      <Badge
                        key={`default-artist-${artist}`}
                        variant="secondary"
                        className="gap-1 pr-1 font-normal"
                      >
                        <span className="text-[10px] uppercase tracking-wide text-muted-foreground">
                          Artist
                        </span>
                        <span>{artist}</span>
                        <button
                          type="button"
                          onClick={() =>
                            setDraftDoNotPlay({
                              ...cloneDoNotPlay(doNotPlayValue),
                              artists: doNotPlayValue.artists.filter((a) => a !== artist),
                            })
                          }
                          aria-label={`Remove ${artist}`}
                          className="ml-0.5 rounded-full p-0.5 text-muted-foreground hover:bg-muted-foreground/20 hover:text-foreground"
                        >
                          <X className="size-3" />
                        </button>
                      </Badge>
                    ))}
                    {doNotPlayValue.tracks.map((track, idx) => (
                      <Badge
                        key={`default-track-${track.spotifyTrackId ?? `${track.title}-${track.artist}-${idx}`}`}
                        variant="secondary"
                        className="gap-1 pr-1 font-normal"
                      >
                        <span>
                          {track.title}
                          {track.artist ? ` · ${track.artist}` : ''}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setDraftDoNotPlay({
                              ...cloneDoNotPlay(doNotPlayValue),
                              tracks: doNotPlayValue.tracks.filter((_, i) => i !== idx),
                            })
                          }
                          aria-label={`Remove ${track.title}`}
                          className="ml-0.5 rounded-full p-0.5 text-muted-foreground hover:bg-muted-foreground/20 hover:text-foreground"
                        >
                          <X className="size-3" />
                        </button>
                      </Badge>
                    ))}
                  </div>
                )}

                <div className="flex items-center gap-2 pt-1">
                  <Button
                    type="button"
                    size="sm"
                    onClick={handleSaveDefaultDnp}
                    disabled={!hasDoNotPlayChanges || updateDefaultDoNotPlay.isPending}
                  >
                    {updateDefaultDoNotPlay.isPending ? 'Saving…' : 'Save defaults'}
                  </Button>
                  {hasDoNotPlayChanges && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => setDraftDoNotPlay(null)}
                      disabled={updateDefaultDoNotPlay.isPending}
                    >
                      Reset
                    </Button>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </SettingsSection>}

      {section === 'usage' && <SettingsSection title="Plan & Usage" description="Review your current plan limits, room allowance, and rolling AI usage.">
        <div className="space-y-6">
          {isUsageLoading || !usage ? (
            <div className="h-44 animate-pulse rounded-lg bg-muted" />
          ) : (
            <>
              <div className="grid gap-5 md:grid-cols-[220px_1fr]">
                <FieldCopy title="Current plan" description="Billing & self-serve upgrades are coming soon." />
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/20 p-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-base font-semibold">{usage.plan.name}</span>
                      <Badge variant="secondary">
                        {usage.plan.priceMonthlyCents !== null && usage.plan.priceMonthlyCents > 0
                          ? `${formatMonthlyPrice(usage.plan.priceMonthlyCents)}/mo`
                          : formatMonthlyPrice(usage.plan.priceMonthlyCents)}
                      </Badge>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {usage.plan.tagline} · {formatResetCountdown(usage.billingWindow.daysRemaining)}
                    </p>
                  </div>
                  <Button asChild size="sm" variant="outline" className="gap-1.5">
                    <Link to="/usage">
                      Open Usage Dashboard
                      <ArrowUpRight className="size-3.5" />
                    </Link>
                  </Button>
                </div>
              </div>

              <div className="grid gap-5 border-t pt-6 md:grid-cols-[220px_1fr]">
                <FieldCopy title="Active limits" description="Live allowance across rooms, AI insights, and rolling AI credits." />
                <div className="space-y-4">
                  {[
                    {
                      label: 'Rooms (monthly cycle)',
                      used: usage.quotas.rooms.used,
                      limit: usage.quotas.rooms.limit,
                      unlimited: usage.quotas.rooms.unlimited,
                      percent: usage.quotas.rooms.percentUsed,
                      status: usage.quotas.rooms.status,
                    },
                    {
                      label: 'AI Insight creations (monthly cycle)',
                      used: usage.quotas.aiInsights.used,
                      limit: usage.quotas.aiInsights.limit,
                      unlimited: usage.quotas.aiInsights.unlimited,
                      percent: usage.quotas.aiInsights.percentUsed,
                      status: usage.quotas.aiInsights.status,
                    },
                    {
                      label: `AI feature credits (${usage.aiWindow.days}-day rolling window)`,
                      used: usage.quotas.aiCredits.used,
                      limit: usage.quotas.aiCredits.limit,
                      unlimited: usage.quotas.aiCredits.unlimited,
                      percent: usage.quotas.aiCredits.percentUsed,
                      status: usage.quotas.aiCredits.status,
                    },
                  ].map((row) => (
                    <div key={row.label} className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium">{row.label}</span>
                        <span className="text-muted-foreground tabular-nums">
                          {row.unlimited ? `${row.used} / Unlimited` : `${row.used} / ${row.limit}`}
                        </span>
                      </div>
                      <Progress
                        value={row.unlimited ? 12 : row.percent}
                        className="h-2"
                        indicatorClassName={getQuotaIndicatorClass(row.status)}
                      />
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      </SettingsSection>}

      {section === 'security' && <>
        <SettingsSection title="Security" description="Manage your password and account access.">
          <form onSubmit={handlePasswordSubmit} className="grid gap-5 md:grid-cols-[220px_1fr]">
            <FieldCopy title="Change password" description="Use at least 8 characters for your new password." />
            <div className="space-y-4">
              <TextField id="currentPassword" label="Current password" type="password" value={currentPassword} error={passwordErrors.currentPassword} onChange={(value) => { setCurrentPassword(value); setPasswordErrors((old) => ({ ...old, currentPassword: undefined })); }} />
              <TextField id="newPassword" label="New password" type="password" value={newPassword} error={passwordErrors.newPassword} onChange={(value) => { setNewPassword(value); setPasswordErrors((old) => ({ ...old, newPassword: undefined })); }} />
              <TextField id="confirmPassword" label="Confirm new password" type="password" value={confirmPassword} error={passwordErrors.confirmPassword} onChange={(value) => { setConfirmPassword(value); setPasswordErrors((old) => ({ ...old, confirmPassword: undefined })); }} />
              <Button type="submit" disabled={updatePassword.isPending || (!currentPassword && !newPassword && !confirmPassword)}>{updatePassword.isPending ? 'Updating…' : 'Update password'}</Button>
            </div>
          </form>
        </SettingsSection>
        <div className="grid gap-5 border-t px-5 py-6 sm:px-7 md:grid-cols-[220px_1fr]">
          <FieldCopy title="Delete account" description="Permanently remove your account and its data." />
          <AlertDialog onOpenChange={(open) => !open && setDeleteConfirmText('')}>
            <AlertDialogTrigger asChild><Button variant="destructive" className="w-fit">Delete account</Button></AlertDialogTrigger>
            <AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Delete your account?</AlertDialogTitle><AlertDialogDescription>This cannot be undone. Type DELETE to confirm.</AlertDialogDescription></AlertDialogHeader><Input value={deleteConfirmText} onChange={(event) => setDeleteConfirmText(event.target.value)} placeholder="DELETE" /><AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction onClick={handleDeleteAccount} disabled={deleteConfirmText !== 'DELETE' || deleteAccount.isPending} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">{deleteAccount.isPending ? 'Deleting…' : 'Delete account'}</AlertDialogAction></AlertDialogFooter></AlertDialogContent>
          </AlertDialog>
        </div>
      </>}

      {section === 'appearance' && <SettingsSection title="Appearance" description="Choose how Sway looks and where updates appear.">
        <div className="space-y-8">
          <div className="grid gap-5 md:grid-cols-[220px_1fr]">
            <FieldCopy title="Color theme" description="Use a light or dark theme, or follow your device." />
            <div className="grid grid-cols-3 gap-3">{([
              ['light', 'Light', Sun], ['dark', 'Dark', Moon], ['system', 'System', Laptop],
            ] as const).map(([value, label, Icon]) => <ChoiceCard key={value} selected={theme === value} onClick={() => setTheme(value)} label={label}><div className={cn('flex h-20 items-center justify-center rounded-md border bg-white text-zinc-900', value === 'dark' && 'bg-zinc-900 text-white', value === 'system' && 'bg-gradient-to-br from-white from-50% to-zinc-900 to-50%')}><Icon className="size-5" /></div></ChoiceCard>)}</div>
          </div>
          <div className="grid gap-5 border-t pt-8 md:grid-cols-[220px_1fr]">
            <FieldCopy title="Toast location" description="Choose where confirmations and notifications appear." />
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{toastPositions.map((item) => <ChoiceCard key={item.value} selected={position === item.value} onClick={() => { setPosition(item.value); toast.success('Notification Position Updated.', { description: `New notifications will appear at the ${item.label.toLowerCase()} of your screen.` }); }} label={item.label}><ToastPreview position={item.value} /></ChoiceCard>)}</div>
          </div>
          <div className="grid gap-5 border-t pt-8 md:grid-cols-[220px_1fr]">
            <FieldCopy
              title="Browser notifications"
              description="Get desktop alerts for new song requests in your room when you're in another tab or DJ app."
            />
            <div className="flex items-start justify-between gap-4 rounded-lg border bg-muted/20 p-4">
              <div className="space-y-1">
                <Label htmlFor="browser-notifications-toggle" className="text-sm font-medium">
                  Desktop request alerts
                </Label>
                <p className="text-xs leading-5 text-muted-foreground">
                  {!browserNotifications.supported
                    ? 'Desktop notifications are unavailable in this browser or context (requires HTTPS on a supported desktop browser).'
                    : browserNotifications.permission === 'denied'
                      ? 'Notifications are blocked for Sway. Allow them in your browser site settings to turn this on.'
                      : 'Fires while your room is open and Sway is unfocused. Rapid bursts are grouped into periodic summaries.'}
                </p>
              </div>
              <Switch
                id="browser-notifications-toggle"
                checked={browserNotifications.enabled}
                disabled={!browserNotifications.supported || browserNotifications.permission === 'denied'}
                onCheckedChange={async (checked) => {
                  if (!checked) {
                    browserNotifications.disable();
                    toast.info('Browser Alerts Muted.', {
                      description: 'Desktop alerts are paused. The browser tab badge will still show unread requests.',
                    });
                    return;
                  }
                  const result = await browserNotifications.enable();
                  if (result === 'enabled') {
                    toast.success('Browser Alerts Enabled.', {
                      description: "You'll be notified of new requests when you're in another tab or app.",
                    });
                  } else if (result === 'denied') {
                    toast.error('Browser Alerts Blocked.', {
                      description: 'Allow notifications for Sway in your browser settings to turn alerts on.',
                    });
                  }
                }}
              />
            </div>
          </div>
        </div>
      </SettingsSection>}
    </div>
  );
}

function SettingsSection({ title, description, children }: { title: string; description: string; children: React.ReactNode }) {
  return <section><div className="border-b px-5 py-6 sm:px-7"><h2 className="text-lg font-semibold">{title}</h2><p className="mt-1 text-sm text-muted-foreground">{description}</p></div><div className="px-5 py-7 sm:px-7">{children}</div></section>;
}
function FieldCopy({ title, description }: { title: string; description: string }) {
  return <div><h3 className="text-sm font-medium">{title}</h3><p className="mt-1 text-sm leading-5 text-muted-foreground">{description}</p></div>;
}
function TextField({ id, label, type = 'text', value, error, onChange }: { id: string; label: string; type?: string; value: string; error?: string; onChange: (value: string) => void }) {
  return <div className="space-y-2"><Label htmlFor={id}>{label}</Label><Input id={id} type={type} value={value} onChange={(event) => onChange(event.target.value)} aria-invalid={!!error} />{error && <p className="text-sm text-destructive">{error}</p>}</div>;
}
function ChoiceCard({ selected, onClick, label, children }: { selected: boolean; onClick: () => void; label: string; children: React.ReactNode }) {
  return <button type="button" onClick={onClick} aria-pressed={selected} className="group text-left"><div className={cn('relative rounded-lg border-2 border-transparent p-1 transition-colors group-hover:border-muted-foreground/30', selected && 'border-foreground')}>{children}{selected && <span className="absolute -right-2 -top-2 flex size-5 items-center justify-center rounded-full bg-foreground text-background"><Check className="size-3" /></span>}</div><span className="mt-2 block text-sm font-medium">{label}</span></button>;
}
function ToastPreview({ position }: { position: ToastPosition }) {
  const [vertical, horizontal] = position.split('-');
  return <div className={cn('flex h-20 rounded-md border bg-muted/40 p-2', vertical === 'top' ? 'items-start' : 'items-end', horizontal === 'left' ? 'justify-start' : horizontal === 'right' ? 'justify-end' : 'justify-center')}><span className="h-3 w-10 rounded-sm bg-foreground/70 shadow-sm" /></div>;
}
