import { useMutation } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useRuntime } from '../runtime-context.js';
import { useAppDispatch } from '../store.js';
import { signedIn } from './auth-slice.js';
import {
  type Credentials,
  InvalidCredentialsError,
  requestToken,
} from './login-api.js';

/** Exchanges a dashboard user's email and password for a session. */
export function LoginForm() {
  const { config, fetch } = useRuntime();
  const dispatch = useAppDispatch();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const login = useMutation({
    mutationFn: (credentials: Credentials) =>
      requestToken(fetch, config.apiUrl, credentials),
    onSuccess: ({ token, expiresIn }) => {
      dispatch(signedIn({ token, expiresAt: Date.now() + expiresIn * 1000 }));
    },
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    login.mutate({ email, password });
  }

  return (
    <main>
      <h1>Sign in</h1>
      <form onSubmit={submit}>
        <label>
          Email
          <input
            type="email"
            autoComplete="username"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </label>
        <label>
          Password
          <input
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </label>
        <button type="submit" disabled={login.isPending}>
          Sign in
        </button>
        {login.isError && (
          <p role="alert">
            {login.error instanceof InvalidCredentialsError
              ? 'Invalid email or password'
              : 'Sign-in failed, try again'}
          </p>
        )}
      </form>
    </main>
  );
}
