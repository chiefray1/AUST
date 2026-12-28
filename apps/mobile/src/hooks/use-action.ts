import { useCallback, useState } from 'react';

import { errorMessage } from '../api/client';
import { useToast } from '../providers/toast-provider';

/**
 * Wraps an async UI action with a busy flag and consistent error toast handling.
 * Returns true when the action succeeded.
 */
export function useAction() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  const run = useCallback(
    async (fn: () => Promise<unknown>, successMessage?: string): Promise<boolean> => {
      setBusy(true);
      try {
        await fn();
        if (successMessage) toast.success(successMessage);
        return true;
      } catch (err) {
        toast.error(errorMessage(err));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [toast],
  );

  return { busy, run };
}
