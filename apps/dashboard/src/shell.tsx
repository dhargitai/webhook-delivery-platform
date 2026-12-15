import { signedOut } from './auth/auth-slice.js';
import { tenantIdOf } from './auth/token-claims.js';
import { useAppDispatch } from './store.js';

interface ShellProps {
  token: string;
}

/** The signed-in dashboard. Its screens come with the next tasks. */
export function Shell({ token }: ShellProps) {
  const dispatch = useAppDispatch();
  const tenantId = tenantIdOf(token);
  return (
    <main>
      <h1>Webhook Delivery Platform</h1>
      <p>
        {tenantId === null ? 'Signed in' : `Signed in to tenant ${tenantId}`}
      </p>
      <button type="button" onClick={() => dispatch(signedOut())}>
        Sign out
      </button>
    </main>
  );
}
