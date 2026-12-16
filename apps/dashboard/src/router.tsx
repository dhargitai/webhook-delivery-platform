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
import { AttemptLog } from './attempts/attempt-log.js';
import { attemptSearchSchema, filtersOf } from './attempts/attempt-search.js';
import { EndpointList } from './endpoints/endpoint-list.js';
import { EndpointPage } from './endpoints/endpoint-page.js';

// The navigation sits here, inside the router, rather than in the shell's
// app bar: the shell is outside the router, so a link there has no router.
const rootRoute = createRootRoute({
  component: () => (
    <Container component="main" maxWidth="lg" sx={{ py: 3 }}>
      <Stack
        component="nav"
        aria-label="Main"
        direction="row"
        spacing={3}
        sx={{ mb: 3 }}
      >
        <Link to="/endpoints" activeProps={{ style: { fontWeight: 'bold' } }}>
          Endpoints
        </Link>
        <Link to="/attempts" activeProps={{ style: { fontWeight: 'bold' } }}>
          Delivery log
        </Link>
      </Stack>
      <Outlet />
    </Container>
  ),
});

// The endpoints are the dashboard's first screen until there is a home page.
const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  beforeLoad: () => {
    throw redirect({ to: '/endpoints' });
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
    return <AttemptLog filters={filtersOf(search)} />;
  },
});

const routeTree = rootRoute.addChildren([
  indexRoute,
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
