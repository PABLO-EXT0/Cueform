import { QueryClient } from '@tanstack/react-query';

/** The one query cache of the app, so that code outside React (the horizon's actions) can read what the screens loaded. */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 30_000,
    },
  },
});
