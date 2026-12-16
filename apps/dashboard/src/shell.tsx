import AppBar from '@mui/material/AppBar';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Toolbar from '@mui/material/Toolbar';
import Typography from '@mui/material/Typography';
import type { ReactNode } from 'react';
import { signedOut } from './auth/auth-slice.js';
import { tenantIdOf } from './auth/token-claims.js';
import { useLiveStatus } from './live/use-live-status.js';
import { useAppDispatch } from './store.js';

interface ShellProps {
  token: string;
  /** The routed screen. */
  children: ReactNode;
}

/**
 * The signed-in dashboard's frame: who is signed in, the live connection and
 * sign-out. It sits outside the router, so it shows at once on every screen.
 */
export function Shell({ token, children }: ShellProps) {
  const dispatch = useAppDispatch();
  const tenantId = tenantIdOf(token);
  const live = useLiveStatus(token);
  return (
    <>
      <AppBar position="static">
        <Toolbar sx={{ gap: 2 }}>
          <Typography variant="h6" component="h1" sx={{ flexGrow: 1 }}>
            Webhook Delivery Platform
          </Typography>
          <Box>
            <Typography variant="body2">
              {tenantId === null
                ? 'Signed in'
                : `Signed in to tenant ${tenantId}`}
            </Typography>
            <Typography variant="body2">Live: {live}</Typography>
          </Box>
          <Button color="inherit" onClick={() => dispatch(signedOut())}>
            Sign out
          </Button>
        </Toolbar>
      </AppBar>
      {children}
    </>
  );
}
