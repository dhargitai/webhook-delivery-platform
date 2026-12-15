import { LoginForm } from './auth/login-form.js';
import { useSessionExpiry } from './auth/session-expiry.js';
import { Shell } from './shell.js';
import { useAppSelector } from './store.js';

/** The sign-in form, or the shell while a session lasts. */
export function App() {
  useSessionExpiry();
  const session = useAppSelector((state) => state.auth.session);
  return session === null ? <LoginForm /> : <Shell token={session.token} />;
}
