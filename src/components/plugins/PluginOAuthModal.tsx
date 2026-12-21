import { CheckCircle2, LogIn, LogOut, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  getPluginSetting,
  pluginOauthSignOut,
  pluginOauthStart,
  pluginOauthStatus,
  pluginOauthSubmit,
  setPluginSetting,
} from '../../services/tauri';
import { useToastStore } from '../../stores/useToastStore';
import { toErrorMessage } from '../../stores/utils';
import type { OAuthBegin, PluginInfo } from '../../types';

const btn =
  'inline-flex min-h-9 items-center justify-center gap-1.5 rounded-[8px] border border-ink/[0.1] bg-soft px-3 text-xs font-medium text-ink transition-colors hover:bg-soft-2 disabled:cursor-not-allowed disabled:opacity-40';
const btnGold =
  'inline-flex min-h-9 items-center justify-center gap-1.5 rounded-[8px] border border-acc/[0.36] bg-acc/[0.12] px-3 text-xs font-medium text-acc transition-colors hover:bg-acc/[0.2] disabled:cursor-not-allowed disabled:opacity-40';
const inputCls =
  'w-full rounded-[8px] border border-ink/[0.1] bg-canvas px-3 py-2 text-xs text-ink placeholder:text-ink-3 outline-none focus:border-acc/[0.5]';

/** OAuth PKCE account sign-in/out modal for any plugin declaring `manifest.oauth`. */
export function PluginOAuthModal({
  plugin,
  onClose,
}: {
  plugin: PluginInfo;
  onClose: () => void;
}) {
  const { manifest } = plugin;
  const id = manifest.id;
  const clientKey = manifest.oauth?.clientIdSetting ?? 'clientId';
  const showToast = useToastStore((s) => s.showToast);

  const [clientId, setClientId] = useState('');
  const [signedIn, setSignedIn] = useState(false);
  const [waiting, setWaiting] = useState<OAuthBegin | null>(null);
  const [pasted, setPasted] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const poll = useRef<number | null>(null);

  const stopPolling = () => {
    if (poll.current !== null) {
      window.clearInterval(poll.current);
      poll.current = null;
    }
  };

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        setClientId((await getPluginSetting(id, clientKey)) ?? '');
        const st = await pluginOauthStatus(id);
        if (!alive) return;
        setSignedIn(st.signedIn);
      } catch (err) {
        if (alive) setError(toErrorMessage(err));
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
      stopPolling();
    };
  }, [id, clientKey]);

  async function handleSignIn() {
    setBusy(true);
    setError(null);
    try {
      await setPluginSetting(id, clientKey, clientId.trim());
      const begin = await pluginOauthStart(id);
      setWaiting(begin);
      stopPolling();
      poll.current = window.setInterval(() => {
        void pluginOauthStatus(id).then((st) => {
          if (st.signedIn) {
            stopPolling();
            setWaiting(null);
            setSignedIn(true);
            showToast(`Signed in to ${manifest.name}`);
          } else if (st.error) {
            stopPolling();
            setWaiting(null);
            setError(st.error);
          }
        });
      }, 1_000);
    } catch (err) {
      setError(toErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmitCallback() {
    if (!pasted.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await pluginOauthSubmit(id, pasted.trim());
      stopPolling();
      setWaiting(null);
      setPasted('');
      setSignedIn(true);
      showToast(`Signed in to ${manifest.name}`);
    } catch (err) {
      setError(toErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleSignOut() {
    setBusy(true);
    setError(null);
    try {
      await pluginOauthSignOut(id);
      stopPolling();
      setWaiting(null);
      setSignedIn(false);
      showToast(`Signed out of ${manifest.name}`);
    } catch (err) {
      setError(toErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${manifest.name} account`}
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-0 sm:items-center sm:p-4"
    >
      <div className="max-h-[90vh] w-full max-w-md space-y-4 overflow-y-auto rounded-t-[12px] border border-ink/[0.12] bg-soft p-4 sm:rounded-[var(--r-card)]">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-ink">
              {manifest.name} account
            </h3>
            <p className="text-xs text-ink-2">
              {manifest.id} · v{manifest.version}
            </p>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="rounded-[6px] p-1 text-ink-2 hover:bg-soft hover:text-ink"
          >
            <X className="h-4 w-4" strokeWidth={1.5} />
          </button>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-[var(--r-row)] border border-bad/[0.4] bg-bad/[0.1] p-3 text-xs text-bad"
          >
            {error}
          </div>
        )}

        {loading ? (
          <p className="py-4 text-center text-xs text-ink-2">Checking account...</p>
        ) : signedIn ? (
          <div className="space-y-3 rounded-[var(--r-row)] border border-acc/[0.3] bg-canvas p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-acc">
                <CheckCircle2 className="h-4 w-4" strokeWidth={1.5} />
                Connected
              </span>
              <button
                type="button"
                className={btn}
                disabled={busy}
                onClick={() => void handleSignOut()}
              >
                <LogOut className="h-3.5 w-3.5" strokeWidth={1.5} />
                <span>Sign out</span>
              </button>
            </div>
            <p className="text-[12px] text-ink-2">
              Your account is signed in and ready for browsing and playback.
            </p>
          </div>
        ) : waiting ? (
          <div className="space-y-3 rounded-[var(--r-row)] border border-ink/[0.08] bg-canvas p-3 text-xs">
            <p className="text-ink">
              Finish signing in inside your browser, then return here.
            </p>
            <p className="break-all text-[12px] text-ink-3">
              Redirect URI: {waiting.redirectUri}
            </p>
            <div className="space-y-1.5 pt-1">
              <label htmlFor="oauth-callback-paste" className="block text-[12px] text-ink-2">
                Or paste the redirected callback URL if the browser didn&apos;t hand back automatically:
              </label>
              <div className="flex gap-1.5">
                <input
                  id="oauth-callback-paste"
                  type="text"
                  value={pasted}
                  onChange={(e) => setPasted(e.target.value)}
                  placeholder="http://127.0.0.1:.../callback?code=..."
                  className={inputCls}
                />
                <button
                  type="button"
                  className={btnGold}
                  disabled={busy || !pasted.trim()}
                  onClick={() => void handleSubmitCallback()}
                >
                  Submit
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="space-y-1.5">
              <label htmlFor="oauth-client-id" className="block text-xs font-medium text-ink">
                OAuth Client ID
              </label>
              <input
                id="oauth-client-id"
                type="text"
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
                placeholder="Paste your app Client ID"
                className={inputCls}
              />
              <p className="text-[12px] text-ink-2">
                Register <code className="text-acc">http://127.0.0.1:43817/callback</code> (or your app redirect URI) in your provider&apos;s developer dashboard.
              </p>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" className={btn} onClick={onClose}>
                Cancel
              </button>
              <button
                type="button"
                className={btnGold}
                disabled={busy || !clientId.trim()}
                onClick={() => void handleSignIn()}
              >
                <LogIn className="h-3.5 w-3.5" strokeWidth={1.5} />
                <span>Sign in</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
