import { useState, type FormEvent } from 'react';
import { login, signup, type Session } from '../api';

const inputClass =
  'mt-1.5 block min-h-12 w-full rounded-lg border border-neutral-400 bg-neutral-950/70 px-3 text-base';

export type AuthMode = 'login' | 'signup';

interface Props {
  mode: AuthMode;
  onModeChange: (mode: AuthMode) => void;
  onDone: (session: Session) => void;
}

export default function AuthForm({ mode, onModeChange, onDone }: Props) {
  const isSignup = mode === 'signup';
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const email = String(form.get('email'));
    const password = String(form.get('password'));
    setError('');
    setBusy(true);
    try {
      onDone(
        isSignup
          ? await signup({ email, password, name: String(form.get('name')) })
          : await login({ email, password }),
      );
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="auth-title" className="card w-full max-w-sm p-6 sm:p-8">
      <h1 id="auth-title" className="text-3xl font-medium tracking-tight">
        {isSignup ? 'Create your account' : 'Log in'}
      </h1>
      <form onSubmit={submit} className="mt-5 space-y-4">
        {isSignup && (
          <label className="block text-sm font-medium">
            Name
            <input name="name" autoComplete="name" required maxLength={60} className={inputClass} />
          </label>
        )}
        <label className="block text-sm font-medium">
          Email
          <input name="email" type="email" autoComplete="email" required className={inputClass} />
        </label>
        <label className="block text-sm font-medium">
          Password
          <input
            name="password"
            type="password"
            autoComplete={isSignup ? 'new-password' : 'current-password'}
            required
            minLength={isSignup ? 6 : undefined}
            aria-describedby={isSignup ? 'password-help' : undefined}
            className={inputClass}
          />
        </label>
        {isSignup && (
          <p id="password-help" className="text-sm text-neutral-300">
            Use at least 6 characters.
          </p>
        )}
        <div role="alert">
          {error && <p className="rounded-lg bg-error-900 px-3 py-2 text-sm text-error-200">{error}</p>}
        </div>
        <button type="submit" disabled={busy} className="button button-main w-full">
          {busy ? 'Please wait…' : isSignup ? 'Sign up' : 'Log in'}
        </button>
      </form>
      <p className="mt-4 text-sm text-neutral-300">
        {isSignup ? 'Already have an account?' : 'New here?'}{' '}
        <button
          type="button"
          onClick={() => {
            onModeChange(isSignup ? 'login' : 'signup');
            setError('');
          }}
          className="min-h-11 px-1 font-medium text-white underline underline-offset-4"
        >
          {isSignup ? 'Log in' : 'Sign up'}
        </button>
      </p>
    </section>
  );
}
