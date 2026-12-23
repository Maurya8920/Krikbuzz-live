/** The error and loading boxes shared by every page. */
export function ErrorBox({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div role="alert" className="card">
      <p>{message}</p>
      <button type="button" onClick={onRetry} className="button button-main mt-4 px-6">
        Try again
      </button>
    </div>
  );
}

export function LoadingBox({ label }: { label: string }) {
  return (
    <div role="status" className="card">
      <span className="sr-only">{label}</span>
      <div className="h-5 w-3/5 animate-pulse rounded bg-neutral-700" />
      <div className="mt-3 h-4 w-2/5 animate-pulse rounded bg-neutral-700" />
    </div>
  );
}
