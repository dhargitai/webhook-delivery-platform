import Container from '@mui/material/Container';
import { RouterContextProvider, RouterProvider } from '@tanstack/react-router';
import { AboutPage } from './about/about-page.js';
import { LoginForm } from './auth/login-form.js';
import { TryPage } from './auth/try-page.js';
import { useSessionExpiry } from './auth/session-expiry.js';
import { pathBelow } from './base-path.js';
import type { AppRouter } from './router.js';
import { useRuntime } from './runtime-context.js';
import { Shell } from './shell.js';
import { useAppSelector } from './store.js';

interface AppProps {
  router: AppRouter;
}

/** The sign-in form, or the routed screens in their shell while a session lasts. */
export function App({ router }: AppProps) {
  useSessionExpiry();
  const session = useAppSelector((state) => state.auth.session);
  const { basePath } = useRuntime();
  const { search, ...location } = router.history.location;
  const pathname = pathBelow(basePath, location.pathname);
  // An invite link always leads to a guest of its own: one opened in a tab
  // still signed in as a tenant user would otherwise keep that session, which
  // has no scenes to run. Outside the router, like the login form.
  if (pathname === '/try' && session?.guest !== true) {
    return (
      <TryPage
        invite={new URLSearchParams(search).get('invite')}
        onSignedIn={() => router.history.replace(`${basePath}about`)}
      />
    );
  }
  if (session === null) {
    // The About page is the one page open to anyone, so a visitor without an
    // invite still learns what the project is.
    if (pathname === '/' || pathname === '/about') {
      return (
        <Container component="main" maxWidth="lg" sx={{ py: 3 }}>
          <AboutPage signedIn={false} guest={false} />
        </Container>
      );
    }
    return <LoginForm />;
  }
  // The shell renders at once, outside the routes, yet its page links are
  // router links: the router's context reaches it without rendering a match.
  return (
    <RouterContextProvider router={router}>
      <Shell token={session.token}>
        <RouterProvider router={router} />
      </Shell>
    </RouterContextProvider>
  );
}
