import { RouterProvider } from '@tanstack/react-router';
import { LoginForm } from './auth/login-form.js';
import { useSessionExpiry } from './auth/session-expiry.js';
import type { AppRouter } from './router.js';
import { Shell } from './shell.js';
import { useAppSelector } from './store.js';

interface AppProps {
  router: AppRouter;
}

/** The sign-in form, or the shell and its routed screens while a session lasts. */
export function App({ router }: AppProps) {
  useSessionExpiry();
  const session = useAppSelector((state) => state.auth.session);
  if (session === null) {
    return <LoginForm />;
  }
  return (
    <Shell token={session.token}>
      <RouterProvider router={router} />
    </Shell>
  );
}
