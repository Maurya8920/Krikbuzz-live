import { useEffect, useState } from 'react';
import { loadSession, saveSession, type Session } from './api';
import AuthForm, { type AuthMode } from './components/AuthForm';
import MatchCentre from './components/MatchCentre';
import MatchList from './components/MatchList';
import Scene from './components/Scene';
import { useMatchRoute } from './useRoute';

/** Chrome's install prompt event; not in TypeScript's DOM types yet. */
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export default function App() {
  const [session, setSession] = useState<Session | null>(loadSession);
  const [authMode, setAuthMode] = useState<AuthMode | null>(null);
  const matchId = useMatchRoute();
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);

  // Offer "Install app" only when the browser says the app can be installed
  // and it is not already running as an installed app.
  useEffect(() => {
    if (window.matchMedia('(display-mode: standalone)').matches) return;
    const onPrompt = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as BeforeInstallPromptEvent);
    };
    const onInstalled = () => setInstallPrompt(null);
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  async function install() {
    const prompt = installPrompt;
    // Hide the button either way: after installing it is done, and after a
    // dismissal the browser decides if/when to offer it again.
    setInstallPrompt(null);
    if (!prompt) return;
    try {
      await prompt.prompt();
      await prompt.userChoice;
    } catch {
      // The prompt could not be shown; the web app works as before.
    }
  }

  function changeSession(next: Session | null) {
    saveSession(next);
    setSession(next);
    setAuthMode(null);
  }

  return (
    <div className="flex min-h-dvh flex-col px-5 pb-8 sm:px-10 sm:pb-12 lg:px-16">
      <Scene showBall={!authMode && !matchId} dim={!!matchId && !authMode} />

      <header className="flex min-h-20 flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2">
        <a
          href="#/"
          onClick={() => setAuthMode(null)}
          className="shrink-0 text-lg font-semibold tracking-tight"
        >
          Krikbuzz Live
        </a>
        <div className="flex min-w-0 items-center gap-1">
          {installPrompt && (
            <button
              type="button"
              onClick={install}
              aria-label="Install Krikbuzz Live app"
              className="header-button mr-0 border border-white/25"
            >
              Install app
            </button>
          )}
          {session ? (
            <div className="flex min-w-0 items-center gap-1">
              <span className="max-w-28 truncate text-sm sm:max-w-none">{session.user.name}</span>
              <button type="button" onClick={() => changeSession(null)} className="header-button">
                Log out
              </button>
            </div>
          ) : authMode ? (
            <button type="button" onClick={() => setAuthMode(null)} className="header-button">
              {matchId ? 'Back to match' : 'Back to matches'}
            </button>
          ) : (
            matchId && (
              <button type="button" onClick={() => setAuthMode('login')} className="header-button">
                Log in
              </button>
            )
          )}
        </div>
      </header>

      {authMode ? (
        <main className="flex flex-1 items-center justify-center py-6">
          <AuthForm mode={authMode} onModeChange={setAuthMode} onDone={changeSession} />
        </main>
      ) : matchId ? (
        <main className="mx-auto w-full max-w-6xl flex-1">
          <MatchCentre
            key={matchId}
            matchId={matchId}
            session={session}
            onLogin={() => setAuthMode('login')}
            onSessionExpired={() => {
              changeSession(null);
              setAuthMode('login');
            }}
          />
        </main>
      ) : (
        <main className="flex flex-1 flex-col justify-between gap-48">
          <MatchList />
          <div className="flex flex-col gap-7 lg:flex-row lg:items-end lg:justify-between">
            <h1 className="text-[clamp(2.1rem,10.2vw,2.75rem)] sm:text-[clamp(3rem,5.2vw,4.75rem)] leading-[1.04] font-medium tracking-[-0.035em]">
              Every ball,
              <br />
              the second it lands
            </h1>
            {!session && (
              <div className="grid grid-cols-2 gap-3 sm:flex">
                <button type="button" onClick={() => setAuthMode('signup')} className="button button-main">
                  Join as a fan
                </button>
                <button type="button" onClick={() => setAuthMode('login')} className="button button-quiet">
                  Log in
                </button>
              </div>
            )}
          </div>
        </main>
      )}
    </div>
  );
}
