import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Container from '@mui/material/Container';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { useMutation } from '@tanstack/react-query';
import { useRuntime } from '../runtime-context.js';
import { useAppDispatch } from '../store.js';
import { signedIn } from './auth-slice.js';
import { GuestSignInError, requestGuestToken } from './guest-api.js';

interface TryPageProps {
  /** The invite code from the link, if it carries one. */
  invite: string | null;
  /** Moves the app to the Demo page, before the session shows it. */
  onSignedIn: () => void;
}

function refusalText(error: unknown): string {
  if (error instanceof GuestSignInError) {
    switch (error.reason) {
      case 'invalid_invite':
        return 'This invite link is not valid.';
      case 'full': {
        const minutes = Math.max(
          1,
          Math.round((error.retryAfterSeconds ?? 60) / 60),
        );
        return `The demo is full right now. Try again in about ${minutes} minute${minutes === 1 ? '' : 's'}.`;
      }
      case 'unavailable':
        return "The demo isn't available here.";
      case 'failed':
        break;
    }
  }
  return 'Could not start the demo, try again.';
}

/**
 * Where an invite link lands: a fresh guest tenant, signed in with one click.
 * No account and no password, and the session lasts an hour.
 */
export function TryPage({ invite, onSignedIn }: TryPageProps) {
  const { config, fetch } = useRuntime();
  const dispatch = useAppDispatch();
  const signIn = useMutation({
    mutationFn: (code: string) => requestGuestToken(fetch, config.apiUrl, code),
    onSuccess: ({ token, expiresIn }) => {
      onSignedIn();
      dispatch(
        signedIn({
          token,
          expiresAt: Date.now() + expiresIn * 1000,
          guest: true,
        }),
      );
    },
  });

  return (
    <Container component="main" maxWidth="sm" sx={{ py: 6 }}>
      <Stack spacing={3}>
        <Typography variant="h4" component="h1">
          Webhook delivery platform
        </Typography>
        <Typography>
          A live, multi-tenant webhook delivery platform: signed deliveries,
          retries with backoff, a circuit breaker, and crash-safe workers. Start
          the demo to get a tenant of your own for an hour, and run three scenes
          that show how it behaves when things go wrong.
        </Typography>
        {invite === null ? (
          <Alert severity="warning">
            This invite link is incomplete. Open the whole link you were sent.
          </Alert>
        ) : (
          <Button
            variant="contained"
            size="large"
            disabled={signIn.isPending}
            onClick={() => signIn.mutate(invite)}
          >
            Start the demo
          </Button>
        )}
        {signIn.isError && (
          <Alert severity="error">{refusalText(signIn.error)}</Alert>
        )}
      </Stack>
    </Container>
  );
}
