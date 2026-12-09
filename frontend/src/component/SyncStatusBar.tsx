type SyncStatusBarProps = {
  isRefreshing: boolean;
  hasError?: boolean;
  onRefresh?: () => void;
};

/**
 * Displays a compact sync indicator and an optional manual refresh trigger.
 */
export default function SyncStatusBar({
  isRefreshing,
  hasError = false,
  onRefresh,
}: SyncStatusBarProps) {
  const dotClass = isRefreshing
    ? "sync-status-dot syncing"
    : hasError
      ? "sync-status-dot error"
      : "sync-status-dot";

  const statusLabel = isRefreshing
    ? "Memperbarui data..."
    : hasError
      ? "Sinkronisasi terganggu"
      : "Data tersinkronisasi";

  return (
    <div className="sync-status-bar" role="status" aria-live="polite" aria-label={statusLabel}>
      <span className={dotClass} aria-hidden="true" />
      {onRefresh && (
        <button
          type="button"
          className="sync-refresh-btn"
          onClick={onRefresh}
          disabled={isRefreshing}
          aria-label="Muat ulang data"
        >
          <svg
            className={`sync-refresh-icon${isRefreshing ? " spinning" : ""}`}
            viewBox="0 0 24 24"
            aria-hidden="true"
          >
            <path d="M21 12a9 9 0 1 1-2.64-6.36" />
            <path d="M21 3v6h-6" />
          </svg>
          Refresh
        </button>
      )}
    </div>
  );
}
