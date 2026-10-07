import { useState } from 'react';
import Button from '../components/ui/Button';
import { Input } from '../components/ui/Input';
import { useAuth } from '../context/AuthContext';

export default function Login() {
  const { login } = useAuth();
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(event) {
    event.preventDefault();
    setSubmitting(true);
    setError('');

    try {
      await login(username, password);
    } catch (err) {
      if (err.response?.status === 429) {
        const seconds = err.response?.data?.retry_after_seconds;
        setError(seconds
          ? `Too many failed attempts. Try again in about ${seconds} seconds.`
          : 'Too many failed attempts. Try again later.');
      } else {
        setError(err.response?.data?.error || 'Unable to sign in. Check the server connection and try again.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="flex min-h-dvh items-center justify-center bg-slate-50 px-4 py-10">
      <div className="w-full max-w-md">
        <div className="mb-6 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-600 text-lg font-bold text-white">
            M
          </div>
          <h1 className="mt-4 text-2xl font-semibold tracking-tight text-slate-950">MIH Group AMS</h1>
          <p className="mt-2 text-sm text-slate-500">Sign in to the attendance management workspace.</p>
        </div>

        <div className="card p-6 sm:p-7">
          <form onSubmit={handleSubmit} className="space-y-5">
            {error && (
              <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                {error}
              </div>
            )}

            <Input
              label="Username"
              name="username"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              required
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              autoFocus
            />

            <Input
              label="Password"
              name="password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />

            <Button type="submit" loading={submitting} className="w-full justify-center">
              Sign in
            </Button>
          </form>
        </div>

        <p className="mt-5 text-center text-xs leading-5 text-slate-400">
          Authentication uses a secure server-side session. Your password is never stored in the browser.
        </p>
      </div>
    </main>
  );
}
