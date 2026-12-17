import { useTheme } from '@mui/material/styles';
import useMediaQuery from '@mui/material/useMediaQuery';

/**
 * Whether the screen is phone-sized (below the theme's `sm`, 600 px), where
 * the dashboard stacks what a wide screen lays out in rows. `noSsr` reads the
 * query on the first render, so a phone never renders the wide layout first.
 */
export function useCompact(): boolean {
  const theme = useTheme();
  return useMediaQuery(theme.breakpoints.down('sm'), { noSsr: true });
}
