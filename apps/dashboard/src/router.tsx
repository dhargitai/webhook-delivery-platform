import Container from '@mui/material/Container';
import Typography from '@mui/material/Typography';
import {
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  redirect,
  type RouterHistory,
} from '@tanstack/react-router';
import { EndpointList } from './endpoints/endpoint-list.js';

const rootRoute = createRootRoute({
  component: () => (
    <Container component="main" maxWidth="lg" sx={{ py: 3 }}>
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
  component: function EndpointPage() {
    const { id } = endpointRoute.useParams();
    return <Typography variant="h5">Endpoint {id}</Typography>;
  },
});

const routeTree = rootRoute.addChildren([
  indexRoute,
  endpointsRoute,
  endpointRoute,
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
