import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import CircularProgress from '@mui/material/CircularProgress';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { useMutation } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useRuntime } from '../runtime-context.js';
import { useAppDispatch } from '../store.js';
import { signedIn } from './auth-slice.js';
import {
  type Credentials,
  InvalidCredentialsError,
  requestToken,
} from './login-api.js';

/** Exchanges a dashboard user's email and password for a session. */
export function LoginForm() {
  const { config, fetch } = useRuntime();
  const dispatch = useAppDispatch();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const login = useMutation({
    mutationFn: (credentials: Credentials) =>
      requestToken(fetch, config.apiUrl, credentials),
    onSuccess: ({ token, expiresIn }) => {
      dispatch(signedIn({ token, expiresAt: Date.now() + expiresIn * 1000 }));
    },
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    login.mutate({ email, password });
  }

  return (
    <Box
      component="main"
      sx={{
        minHeight: '100dvh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        bgcolor: 'grey.100',
        px: 2,
      }}
    >
      <Paper
        variant="outlined"
        sx={{ width: '100%', maxWidth: 400, p: { xs: 3, sm: 4 } }}
      >
        <Stack component="form" onSubmit={submit} spacing={2.5}>
          <Box>
            <Typography
              variant="overline"
              color="primary"
              sx={{ fontWeight: 600, lineHeight: 1.5 }}
            >
              Webhook Delivery Platform
            </Typography>
            <Typography variant="h5" component="h1">
              Sign in
            </Typography>
            <Typography variant="body2" color="text.secondary">
              Sign in to your tenant&apos;s dashboard
            </Typography>
          </Box>
          <TextField
            label="Email"
            type="email"
            autoComplete="username"
            autoFocus
            fullWidth
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            // Required by the browser, without the label's asterisk: every
            // field is required, so the mark would tell nothing apart.
            slotProps={{ htmlInput: { required: true } }}
          />
          <TextField
            label="Password"
            type="password"
            autoComplete="current-password"
            fullWidth
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            slotProps={{ htmlInput: { required: true } }}
          />
          {login.isError && (
            <Alert severity="error">
              {login.error instanceof InvalidCredentialsError
                ? 'Invalid email or password'
                : 'Sign-in failed, try again'}
            </Alert>
          )}
          <Button
            type="submit"
            variant="contained"
            size="large"
            fullWidth
            disabled={login.isPending}
            startIcon={
              login.isPending ? (
                <CircularProgress size={18} color="inherit" aria-hidden />
              ) : undefined
            }
          >
            {login.isPending ? 'Signing in…' : 'Sign in'}
          </Button>
        </Stack>
      </Paper>
    </Box>
  );
}
