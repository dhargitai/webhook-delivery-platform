import AppBar from '@mui/material/AppBar';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Divider from '@mui/material/Divider';
import IconButton from '@mui/material/IconButton';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import SvgIcon from '@mui/material/SvgIcon';
import Toolbar from '@mui/material/Toolbar';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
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

/**
 * The signed-in dashboard's frame: who is signed in, the live connection and
 * sign-out. It sits outside the router, so it shows at once on every screen.
 * On a phone, the tenant and sign-out move into a menu, so the bar keeps one
 * row; the live connection stays on the bar as a dot.
 */
export function Shell({ token, children }: ShellProps) {
  const dispatch = useAppDispatch();
  const compact = useCompact();
  const tenantId = tenantIdOf(token);
  const live = useAppSelector((state) => state.live.status);
  const signedInAs =
    tenantId === null ? 'Signed in' : `Signed in to tenant ${tenantId}`;
  const signOut = () => dispatch(signedOut());
  return (
    <>
      <AppBar position="static">
        <Toolbar sx={{ gap: 2 }}>
          <Typography
            variant={compact ? 'subtitle1' : 'h6'}
            component="h1"
            sx={{ flexGrow: 1, lineHeight: compact ? 1.2 : undefined }}
          >
            Webhook Delivery Platform
          </Typography>
          {compact ? (
            <>
              <LiveDot status={live} />
              <AccountMenu
                signedInAs={signedInAs}
                live={live}
                onSignOut={signOut}
              />
            </>
          ) : (
            <>
              <Box>
                <Typography variant="body2">{signedInAs}</Typography>
                <Typography variant="body2">Live: {live}</Typography>
              </Box>
              <Button color="inherit" onClick={signOut}>
                Sign out
              </Button>
            </>
          )}
        </Toolbar>
      </AppBar>
      {children}
    </>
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

interface AccountMenuProps {
  signedInAs: string;
  live: LiveStatus;
  onSignOut: () => void;
}

/** The phone's menu: who is signed in, the live status and sign-out. */
function AccountMenu({ signedInAs, live, onSignOut }: AccountMenuProps) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  return (
    <>
      <IconButton
        color="inherit"
        edge="end"
        aria-label="Account menu"
        aria-haspopup="menu"
        aria-expanded={anchor !== null}
        onClick={(event) => setAnchor(event.currentTarget)}
      >
        <MenuIcon />
      </IconButton>
      <Menu
        anchorEl={anchor}
        open={anchor !== null}
        onClose={() => setAnchor(null)}
      >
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
            setAnchor(null);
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
