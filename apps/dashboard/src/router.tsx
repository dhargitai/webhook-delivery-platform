import Container from '@mui/material/Container';
import {
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  redirect,
  type RouterHistory,
} from '@tanstack/react-router';
import { AboutPage } from './about/about-page.js';
import { AttemptLog } from './attempts/attempt-log.js';
import { attemptSearchSchema } from './attempts/attempt-search.js';
import { EndpointList } from './endpoints/endpoint-list.js';
import { DemoPage } from './demo/demo-page.js';
import { EndpointPage } from './endpoints/endpoint-page.js';
import { useAppSelector } from './store.js';

// Every screen, in the page column. The app bar and its page links are the
// shell's, around the router (see App).
const rootRoute = createRootRoute({
  component: function Layout() {
    return (
      <Container component="main" maxWidth="lg" sx={{ py: 3 }}>
        <Outlet />
      </Container>
    );
  },
});

// The About page is the dashboard's first screen, signed in or not.
const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  beforeLoad: () => {
    throw redirect({ to: '/about' });
  },
});

const aboutRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: 'about',
  component: function AboutRoute() {
    const guest = useAppSelector((state) => state.auth.session?.guest === true);
    return <AboutPage signedIn guest={guest} />;
  },
});

const endpointsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: 'endpoints',
  component: EndpointList,
});

const endpointRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: 'endpoints/$id',
  component: function EndpointRoute() {
    const { id } = endpointRoute.useParams();
    // Keyed by id, so moving to another endpoint starts its editors afresh.
    return <EndpointPage key={id} id={id} />;
  },
});

const attemptsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: 'attempts',
  validateSearch: attemptSearchSchema,
  component: function AttemptsRoute() {
    const search = attemptsRoute.useSearch();
    return <AttemptLog search={search} />;
  },
});

const demoRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: 'demo',
  component: DemoPage,
});

// An invite link opened by someone already signed in: nothing to sign in to.
const tryRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: 'try',
  beforeLoad: () => {
    throw redirect({ to: '/about' });
  },
});

const routeTree = rootRoute.addChildren([
  indexRoute,
  aboutRoute,
  demoRoute,
  tryRoute,
  endpointsRoute,
  endpointRoute,
  attemptsRoute,
]);

/**
 * The signed-in dashboard's routes, on the history given (memory in tests),
 * below the folder it is served from.
 */
export function createAppRouter(history: RouterHistory, basepath: string) {
  return createRouter({ routeTree, history, basepath });
}

export type AppRouter = ReturnType<typeof createAppRouter>;

// Types `Link`'s `to` and `params` against these routes.
declare module '@tanstack/react-router' {
  interface Register {
    router: AppRouter;
  }
}
