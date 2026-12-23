import { useEffect, useState } from 'react';

/** Reads the match id from an address like #/match/demo. null means the home page. */
function currentMatchId(): string | null {
  const id = /^#\/match\/([^/]+)$/.exec(location.hash)?.[1];
  try {
    return id ? decodeURIComponent(id) : null;
  } catch {
    return null;
  }
}

export function useMatchRoute(): string | null {
  const [matchId, setMatchId] = useState(currentMatchId);
  useEffect(() => {
    const update = () => {
      setMatchId(currentMatchId());
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);
  return matchId;
}
