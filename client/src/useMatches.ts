import { useCallback, useEffect, useState } from 'react';
import { getMatches, type Match } from './api';

export function useMatches() {
  const [matches, setMatches] = useState<Match[] | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    setError('');
    setMatches(null);
    getMatches().then(setMatches, (err: Error) => setError(err.message));
  }, []);
  useEffect(load, [load]);

  return { matches, error, reload: load };
}
