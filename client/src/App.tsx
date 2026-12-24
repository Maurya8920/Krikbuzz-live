import { useState } from 'react';
import { loadSession, saveSession, type Session } from './api';
import AuthForm, { type AuthMode } from './components/AuthForm';
import MatchCentre from './components/MatchCentre';
import MatchList from './components/MatchList';
import Scene from './components/Scene';
import { useMatchRoute } from './useRoute';

export default function App() {
  const [session, setSession] = useState<Session | null>(loadSession);
  const [authMode, setAuthMode] = useState<AuthMode | null>(null);
  const matchId = useMatchRoute();

  function changeSession(next: Session | null) {
    saveSession(next);
    setSession(next);
    setAuthMode(null);
  }

  return (
    <div className="flex min-h-dvh flex-col px-5 pb-8 sm:px-10 sm:pb-12 lg:px-16">
      <Scene showBall={!authMode && !matchId} dim={!!matchId && !authMode} />

      <header className="flex min-h-20 items-center justify-between gap-4">
        <a href="#/" onClick={() => setAuthMode(null)} className="text-lg font-semibold tracking-tight">
          Krikbuzz Live
        </a>
        {session ? (
          <div className="flex min-w-0 items-center gap-1">
            <span className="truncate text-sm">{session.user.name}</span>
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
