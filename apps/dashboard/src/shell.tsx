import AppBar from '@mui/material/AppBar';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Container from '@mui/material/Container';
import Divider from '@mui/material/Divider';
import IconButton from '@mui/material/IconButton';
import MuiLink from '@mui/material/Link';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import SvgIcon from '@mui/material/SvgIcon';
import Toolbar from '@mui/material/Toolbar';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import { Link as RouterLink } from '@tanstack/react-router';
import { type ReactNode, useState } from 'react';
import { signedOut } from './auth/auth-slice.js';
import { tenantIdOf } from './auth/token-claims.js';
import { useCompact } from './layout/use-compact.js';
import type { LiveStatus } from './live/live-slice.js';
import { useAppDispatch, useAppSelector } from './store.js';

interface ShellProps {
  token: string;
  /** The routed screen. */
  children: ReactNode;
}

/** The dashboard's pages, in the bar's order. */
type Page = {
  to: '/about' | '/endpoints' | '/attempts' | '/demo';
  label: string;
};

function pagesFor(guest: boolean): Page[] {
  return [
    { to: '/about', label: 'About this project' },
    { to: '/endpoints', label: 'Endpoints' },
    { to: '/attempts', label: 'Delivery log' },
    // Only a public demo guest has scenes to run.
    ...(guest ? [{ to: '/demo', label: 'Demo' } as const] : []),
  ];
}

/**
 * The signed-in dashboard's frame: the pages, who is signed in, the live
 * connection and sign-out. It sits outside the routes, so it shows at once on
 * every screen, inside the router's context, so its links are router links.
 * Its content keeps the screens' width. The pages are a centred row under
 * the bar; on a phone they move into the bar's menu with the account, and
 * the live connection stays on the bar as a dot.
 */
export function Shell({ token, children }: ShellProps) {
  const dispatch = useAppDispatch();
  const compact = useCompact();
  const tenantId = tenantIdOf(token);
  const guest = useAppSelector((state) => state.auth.session?.guest === true);
  const live = useAppSelector((state) => state.live.status);
  const signedInAs =
    tenantId === null ? 'Signed in' : `Signed in to tenant ${tenantId}`;
  const signOut = () => dispatch(signedOut());
  const pages = pagesFor(guest);
  return (
    <>
      <AppBar position="static">
        <Container maxWidth="lg">
          <Toolbar disableGutters sx={{ gap: 3 }}>
            <Box sx={{ flex: '1 1 auto', minWidth: 0 }}>
              <Typography
                variant={compact ? 'subtitle1' : 'h6'}
                component="h1"
                noWrap
                sx={{ lineHeight: compact ? 1.2 : undefined }}
              >
                Webhook Delivery Platform
              </Typography>
            </Box>
            <Box
              sx={{
                flex: '0 1 auto',
                minWidth: 0,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'flex-end',
                gap: 2,
              }}
            >
              {compact ? (
                <>
                  <LiveDot status={live} />
                  <AppMenu
                    pages={pages}
                    signedInAs={signedInAs}
                    live={live}
                    onSignOut={signOut}
                  />
                </>
              ) : (
                <>
                  <Box sx={{ minWidth: 0 }}>
                    <Typography variant="body2" noWrap title={signedInAs}>
                      {signedInAs}
                    </Typography>
                    <Typography variant="body2">Live: {live}</Typography>
                  </Box>
                  <Button
                    color="inherit"
                    onClick={signOut}
                    sx={{ flexShrink: 0 }}
                  >
                    Sign out
                  </Button>
                </>
              )}
            </Box>
          </Toolbar>
        </Container>
      </AppBar>
      {!compact && <MainNav pages={pages} />}
      {children}
    </>
  );
}

/** The pages as a centred row of links under the bar, the current one bold. */
function MainNav({ pages }: { pages: Page[] }) {
  return (
    <Container maxWidth="lg">
      <Box
        component="nav"
        aria-label="Main"
        sx={{
          display: 'flex',
          justifyContent: 'center',
          flexWrap: 'wrap',
          columnGap: 3,
          rowGap: 1,
          pt: 3,
        }}
      >
        {pages.map((page) => (
          <MuiLink
            key={page.to}
            component={RouterLink}
            to={page.to}
            activeProps={{ style: { fontWeight: 'bold' } }}
          >
            {page.label}
          </MuiLink>
        ))}
      </Box>
    </Container>
  );
}

/** The live connection as a dot: green while connected, grey otherwise. */
function LiveDot({ status }: { status: LiveStatus }) {
  const label = `Live: ${status}`;
  return (
    <Tooltip title={label}>
      <Box
        role="img"
        aria-label={label}
        sx={{
          width: 10,
          height: 10,
          flexShrink: 0,
          borderRadius: '50%',
          bgcolor: status === 'connected' ? 'success.light' : 'grey.400',
          border: 1,
          borderColor: 'common.white',
        }}
      />
    </Tooltip>
  );
}

interface AppMenuProps {
  pages: Page[];
  signedInAs: string;
  live: LiveStatus;
  onSignOut: () => void;
}

/**
 * The phone's menu: the pages, then who is signed in, the live status and
 * sign-out.
 */
function AppMenu({ pages, signedInAs, live, onSignOut }: AppMenuProps) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const close = () => setAnchor(null);
  return (
    <>
      <IconButton
        color="inherit"
        edge="end"
        aria-label="Menu"
        aria-haspopup="menu"
        aria-expanded={anchor !== null}
        onClick={(event) => setAnchor(event.currentTarget)}
      >
        <MenuIcon />
      </IconButton>
      <Menu anchorEl={anchor} open={anchor !== null} onClose={close}>
        {pages.map((page) => (
          <MenuItem
            key={page.to}
            component={RouterLink}
            to={page.to}
            onClick={close}
          >
            {page.label}
          </MenuItem>
        ))}
        <Divider />
        <Box sx={{ px: 2, py: 1, maxWidth: 280 }}>
          <Typography variant="body2" sx={{ wordBreak: 'break-all' }}>
            {signedInAs}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Live: {live}
          </Typography>
        </Box>
        <Divider />
        <MenuItem
          onClick={() => {
            close();
            onSignOut();
          }}
        >
          Sign out
        </MenuItem>
      </Menu>
    </>
  );
}

/** Material's "menu" icon, inline, rather than a dependency for one icon. */
function MenuIcon() {
  return (
    <SvgIcon>
      <path d="M3 18h18v-2H3zm0-5h18v-2H3zm0-7v2h18V6z" />
    </SvgIcon>
  );
}
