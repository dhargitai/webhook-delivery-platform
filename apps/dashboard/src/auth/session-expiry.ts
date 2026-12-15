import { useEffect } from 'react';
import { useAppDispatch, useAppSelector } from '../store.js';
import { signedOut } from './auth-slice.js';

/** Signs the user out the moment their token expires. */
export function useSessionExpiry(): void {
  const expiresAt = useAppSelector((state) => state.auth.session?.expiresAt);
  const dispatch = useAppDispatch();
  useEffect(() => {
    if (expiresAt === undefined) {
      return;
    }
    const timer = setTimeout(
      () => dispatch(signedOut()),
      Math.max(0, expiresAt - Date.now()),
    );
    return () => {
      clearTimeout(timer);
    };
  }, [expiresAt, dispatch]);
}
