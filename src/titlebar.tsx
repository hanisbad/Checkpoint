import { useEffect, useState, type ReactNode } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import logo from "../mark.svg";

const appWindow = getCurrentWindow();

export function TitleBar({
  children,
  onError,
}: {
  children?: ReactNode;
  onError: (message: string) => void;
}) {
  const [maximized, setMaximized] = useState(false);
  const toggleLabel = maximized ? "Restore window" : "Maximize window";

  useEffect(() => {
    // Also follow Windows shortcuts, snapping and double-clicks on the header.
    const sync = () =>
      appWindow
        .isMaximized()
        .then(setMaximized)
        .catch((e) => onError(String(e)));
    void sync();
    window.addEventListener("resize", sync);
    return () => window.removeEventListener("resize", sync);
  }, [onError]);

  function control(label: string, path: string, action: () => Promise<void>) {
    return (
      <button
        type="button"
        aria-label={label}
        title={label}
        onClick={() => action().catch((e) => onError(String(e)))}
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 12 12"
          fill="none"
          stroke="currentColor"
        >
          <path d={path} />
        </svg>
      </button>
    );
  }

  return (
    <header data-tauri-drag-region="deep">
      <div className="brand">
        <img src={logo} alt="" draggable={false} />
        <span>Checkpoint</span>
      </div>
      {children ?? <div className="grow" />}
      <div
        className="window-controls"
        role="group"
        aria-label="Window controls"
      >
        {control("Minimize window", "M1 6.5h10", () => appWindow.minimize())}
        {control(
          toggleLabel,
          maximized
            ? "M3.5 3.5v-2h7v7h-2 M1.5 3.5h7v7h-7z"
            : "M1.5 1.5h9v9h-9z",
          () => appWindow.toggleMaximize(),
        )}
        {control("Close window", "M1 1l10 10M11 1 1 11", () =>
          appWindow.close(),
        )}
      </div>
    </header>
  );
}
