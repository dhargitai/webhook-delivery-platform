import Container from '@mui/material/Container';
import Stack from '@mui/material/Stack';
import {
  createRootRoute,
  createRoute,
  createRouter,
  Link,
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

// The navigation sits here, inside the router, rather than in the shell's
// app bar: the shell is outside the router, so a link there has no router.
const rootRoute = createRootRoute({
  component: function Layout() {
    // Only a public demo guest has scenes to run.
    const guest = useAppSelector((state) => state.auth.session?.guest === true);
    return (
      <Container component="main" maxWidth="lg" sx={{ py: 3 }}>
        <Stack
          component="nav"
          aria-label="Main"
          direction="row"
          spacing={3}
          sx={{ mb: 3 }}
        >
          <Link to="/about" activeProps={{ style: { fontWeight: 'bold' } }}>
            About this project
          </Link>
          <Link to="/endpoints" activeProps={{ style: { fontWeight: 'bold' } }}>
            Endpoints
          </Link>
          <Link to="/attempts" activeProps={{ style: { fontWeight: 'bold' } }}>
            Delivery log
          </Link>
          {guest && (
            <Link to="/demo" activeProps={{ style: { fontWeight: 'bold' } }}>
              Demo
            </Link>
          )}
        </Stack>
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

/** The signed-in dashboard's routes, on the history given (memory in tests). */
export function createAppRouter(history: RouterHistory) {
  return createRouter({ routeTree, history });
}

export type AppRouter = ReturnType<typeof createAppRouter>;

// Types `Link`'s `to` and `params` against these routes.
declare module '@tanstack/react-router' {
  interface Register {
    router: AppRouter;
  }
}
