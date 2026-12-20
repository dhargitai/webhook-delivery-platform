import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogContentText from '@mui/material/DialogContentText';
import DialogTitle from '@mui/material/DialogTitle';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { type FormEvent, useState } from 'react';
import { ApiError } from '../api/api-client.js';
import { useCompact } from '../layout/use-compact.js';
import { useCreateEndpoint } from './endpoint-queries.js';

/**
 * Registers an endpoint, then shows its signing secret, which the API never
 * returns again.
 */
export function CreateEndpoint() {
  const [formOpen, setFormOpen] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  return (
    <>
      <Button variant="contained" onClick={() => setFormOpen(true)}>
        New endpoint
      </Button>
      {formOpen && (
        <CreateEndpointForm
          onCancel={() => setFormOpen(false)}
          onCreated={(created) => {
            setFormOpen(false);
            setSecret(created);
          }}
        />
      )}
      {secret !== null && (
        <SecretDialog secret={secret} onStored={() => setSecret(null)} />
      )}
    </>
  );
}

interface FormErrors {
  url?: string | undefined;
  description?: string | undefined;
  /** A failure no field explains. */
  form?: string | undefined;
}

/**
 * Where to show why the API refused the endpoint. Its refusals name the
 * field, a host that is not allowed included (`errors[{ path: 'url' }]`).
 */
function formErrorsOf(error: unknown): FormErrors {
  if (error instanceof ApiError && error.fieldErrors.length > 0) {
    const on = (path: string) =>
      error.fieldErrors.find((issue) => issue.path === path)?.message;
    return { url: on('url'), description: on('description') };
  }
  return { form: 'Could not create the endpoint, try again.' };
}

interface CreateEndpointFormProps {
  onCancel: () => void;
  onCreated: (secret: string) => void;
}

function CreateEndpointForm({ onCancel, onCreated }: CreateEndpointFormProps) {
  // A phone gives the form, and the long secret, the whole screen.
  const compact = useCompact();
  const [url, setUrl] = useState('');
  const [description, setDescription] = useState('');
  const create = useCreateEndpoint();
  const errors: FormErrors = create.isError ? formErrorsOf(create.error) : {};

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    create.mutate(
      { url, description: description === '' ? null : description },
      { onSuccess: ({ secret }) => onCreated(secret) },
    );
  }

  return (
    <Dialog
      open
      onClose={onCancel}
      fullWidth
      maxWidth="sm"
      fullScreen={compact}
      aria-labelledby="new-endpoint-title"
    >
      <form onSubmit={submit} noValidate>
        <DialogTitle id="new-endpoint-title">New endpoint</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            {errors.form !== undefined && (
              <Alert severity="error">{errors.form}</Alert>
            )}
            <TextField
              label="URL"
              required
              autoFocus
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              error={errors.url !== undefined}
              helperText={errors.url ?? 'https, on port 443 or 8443'}
            />
            <TextField
              label="Description"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              error={errors.description !== undefined}
              helperText={errors.description}
            />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onCancel}>Cancel</Button>
          <Button type="submit" variant="contained" disabled={create.isPending}>
            Create
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

interface SecretDialogProps {
  secret: string;
  onStored: () => void;
}

type CopyState = 'idle' | 'copied' | 'refused';

/**
 * The one time the signing secret is shown. It closes only when the user
 * says it is stored: no Escape and no click outside, so it cannot be lost to
 * a slip of the hand.
 */
function SecretDialog({ secret, onStored }: SecretDialogProps) {
  const compact = useCompact();
  const [copy, setCopy] = useState<CopyState>('idle');

  function copyToClipboard() {
    navigator.clipboard.writeText(secret).then(
      () => setCopy('copied'),
      () => setCopy('refused'),
    );
  }

  return (
    // No onClose: neither Escape nor a click outside can close it.
    <Dialog
      open
      fullWidth
      maxWidth="sm"
      fullScreen={compact}
      aria-labelledby="signing-secret-title"
    >
      <DialogTitle id="signing-secret-title">Signing secret</DialogTitle>
      <DialogContent>
        <Stack spacing={2}>
          <DialogContentText>
            Your receiver verifies every request with this secret. It is shown
            only now: store it before you close this window.
          </DialogContentText>
          {/* Clarity records the page's text, so it masks the secret. */}
          <Typography
            component="code"
            data-clarity-mask="true"
            sx={{ fontFamily: 'monospace', wordBreak: 'break-all' }}
          >
            {secret}
          </Typography>
          {copy === 'copied' && <Alert severity="success">Copied</Alert>}
          {copy === 'refused' && (
            <Alert severity="warning">
              The browser refused the clipboard: select the secret and copy it
              by hand.
            </Alert>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={copyToClipboard}>Copy</Button>
        <Button variant="contained" onClick={onStored}>
          I&apos;ve stored it
        </Button>
      </DialogActions>
    </Dialog>
  );
}
