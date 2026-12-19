import { useQuery } from '@tanstack/react-query';
import { useApiClient } from '../endpoints/endpoint-queries.js';
import { getContact } from './about-api.js';

/** The contact address; it does not change while the page is open. */
export function useContact() {
  const client = useApiClient();
  return useQuery({
    queryKey: ['about', 'contact'],
    queryFn: () => getContact(client),
    staleTime: Infinity,
  });
}
