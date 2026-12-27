import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  Folder,
  FolderOpen,
  FolderPlus,
  GitBranch,
  HardDrive,
  History,
  LoaderCircle,
  MousePointer2,
  Plus,
  Settings2,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import {
  type Action,
  type Launch,
  type Version,
  type View,
  bytes,
  choose,
  launch,
  nameOf,
  run,
  timestamp,
} from "./data";
import { Comparison, Modal, Toggle, WelcomeArt } from "./ui";
import HistoryView, { type Dialog } from "./history";
import { Finder, ConfirmRestore } from "./recovery";
import { TitleBar } from "./titlebar";
import "./style.css";

function Busy({ label }: { label: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = ref.current!;
    node.showModal();
    return () => node.close();
  }, []);
  return (
    <dialog
      ref={ref}
      onCancel={(e) => e.preventDefault()}
      className="busy"
      aria-label={label}
    >
      <LoaderCircle className="spin" />
      {label}
    </dialog>
  );
}

function App() {
  const [view, update] = useState<View>();
  const [path, setPath] = useState("");
  const [selected, select] = useState(0);
  const [key, reset] = useState(0);
  const [modal, display] = useState<Dialog | null>(null);
  const [input, type] = useState("");
  const [automatic, setAutomatic] = useState(true);
  const [busy, working] = useState("");
  const [error, fail] = useState("");
  const [toast, notify] = useState("");
  const [checked, report] = useState("");
  const [drag, setDrag] = useState(false);
  const findButton = useRef<HTMLButtonElement>(null);
  const current = useRef(0),
    locked = useRef(false),
    queued = useRef<string | Launch>("");
  const folder = view?.folders.find((f) => f.id === view.current);
  const close = () => {
    display(null);
    fail("");
  };
  const open = (d: Dialog) => {
    fail("");
    report("");
    type(d.type === "rename" ? d.version.label : "");
    display(d);
  };
  function show(data: View, id = 0) {
    current.current = data.current;
    update(data);
    select(id);
    reset((k) => k + 1);
  }
  async function guard(label: string, fn: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    working(label);
    fail("");
    notify("");
    try {
      await fn();
    } catch (e) {
      fail(String(e));
    } finally {
      locked.current = false;
      working("");
      if (queued.current) {
        const pending = queued.current;
        queued.current = "";
        void navigate(pending);
      }
    }
  }
  async function navigate(request?: string | Launch) {
    if (locked.current) {
      if (request) queued.current = request;
      return;
    }
    const intent = typeof request === "object" ? request : undefined;
    const target = typeof request === "string" ? request : intent?.path;
    await guard("", async () => {
      close();
      const home = await run(0, { op: "view" });
      const normalized = (s: string) =>
        s
          .replace(/[\\/]+$/, "")
          .replaceAll("/", "\\")
          .toLowerCase();
      const found = target
        ? home.folders.find((f) => normalized(f.path) === normalized(target))
        : home.folders[0];
      const data = found ? await run(found.id, { op: "view" }) : home;
      const version = data.versions.find((v) => v.id === intent?.version);
      show(data, version?.id);
      setPath(found ? "" : (target ?? ""));
      type("");
      setAutomatic(true);
      if (intent?.action === "save" && found) open({ type: "save" });
      if (intent?.action === "delete" && found) open({ type: "chooseDelete" });
      if (intent?.action === "restore") {
        if (version) open({ type: "restore", version });
        else fail("This version is no longer available. Nothing was changed.");
      }
    });
  }
  useEffect(() => {
    const readLaunch = async () => {
      const p = await launch();
      if (p) await navigate(p);
    };
    const refresh = async (id: number) => {
      if (id !== current.current || locked.current) return;
      try {
        const data = await run(id, { op: "view" });
        if (id === current.current && !locked.current) update(data);
      } catch (e) {
        fail(String(e));
      }
    };
    const subscriptions = [
      listen("open-folder", readLaunch),
      listen<number>("version-saved", (e) => void refresh(e.payload)),
      listen<number>("watch-status", (e) => void refresh(e.payload)),
      listen("busy-exit", () =>
        fail("Wait for the current save or restore before quitting."),
      ),
      getCurrentWebview().onDragDropEvent((e) => {
        setDrag(e.payload.type === "enter" || e.payload.type === "over");
        if (e.payload.type === "drop" && e.payload.paths.length)
          void navigate(e.payload.paths[0]);
      }),
    ];
    void Promise.all(subscriptions)
      .then(async () => navigate((await launch()) ?? undefined))
      .catch((e) => fail(String(e)));
    return () => {
      subscriptions.forEach((s) => void s.then((off) => off()));
    };
  }, []);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => notify(""), 4000);
    return () => clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    const listener = (e: KeyboardEvent) => {
      if (
        (e.ctrlKey || e.metaKey) &&
        ["s", "f"].includes(e.key.toLowerCase()) &&
        folder &&
        !path &&
        !modal &&
        !busy
      ) {
        e.preventDefault();
        if (e.key.toLowerCase() === "f") findButton.current?.click();
        else open({ type: "save" });
      }
    };
    document.addEventListener("keydown", listener);
    return () => document.removeEventListener("keydown", listener);
  }, [folder, modal, busy, path]);

  async function pick() {
    try {
      const chosen = await choose();
      if (chosen) await navigate(chosen);
    } catch (e) {
      fail(String(e));
    }
  }
  function act(action: Action, label: string, done: string) {
    return guard(label, async () => {
      const result = await run(current.current, action);
      if (
        action.op === "automatic" ||
        action.op === "explorer" ||
        action.op === "reveal"
      ) {
        update(result);
        if (action.op === "reveal") close();
      } else {
        const focus =
          action.op === "rename"
            ? action.id
            : action.op === "fork"
              ? result.versions[0].id
              : 0;
        show(result, focus);
        close();
        setPath("");
      }
      notify(done);
    });
  }
  async function copy(version: Version, path?: string) {
    try {
      const parent = await choose();
      if (!parent) return;
      await guard("Saving a separate copy…", async () => {
        const dest = await run<string>(
          current.current,
          path
            ? { op: "copyFile", id: version.id, path, parent }
            : { op: "export", id: version.id, parent },
        );
        close();
        notify("Saved to " + dest);
      });
    } catch (e) {
      fail(String(e));
    }
  }
  const banner = error && (
    <div className="alert" role="alert">
      <CircleAlert />
      <span>{error}</span>
      <button className="icon" aria-label="Dismiss" onClick={() => fail("")}>
        <X />
      </button>
    </div>
  );
  if (!view)
    return (
      <div className="app">
        <TitleBar onError={fail} />
        <div className="startup">
          {banner || <LoaderCircle className="spin" />}
          {error && (
            <button className="secondary" onClick={() => navigate()}>
              Try again
            </button>
          )}
        </div>
      </div>
    );
  const explorer = () =>
    act(
      { op: "explorer", on: !view.explorer },
      "Updating Explorer…",
      view.explorer
        ? "Versions removed from Explorer"
        : "Versions added to Explorer",
    );
  const autoSwitch = folder && (
    <Toggle
      label="Automatic saves"
      on={folder.automatic}
      change={(on) =>
        act(
          { op: "automatic", on },
          "",
          on ? "Automatic saves on" : "Automatic saves paused",
        )
      }
    />
  );
  const autoHint =
    "Saves 20 seconds after you stop editing. Closing the window keeps Checkpoint running in the tray.";
  const hasBranches = view.versions.some((v) => v.branch !== folder?.active);
  // Leave the preview mounted when asking for confirmation so Cancel returns
  // to the same search, draft, scroll position and keyboard focus.
  const previewDialog = modal?.type === "restore" ? modal.returnTo : modal;
  const usedNames = new Set(
    view.versions
      .filter((v) => v.branch === folder?.active)
      .map((v) => v.label),
  );
  let next = usedNames.size + 1;
  while (usedNames.has("Version " + next)) next++;
  const defaultName = folder ? "Version " + next : "First version";
  const firstSave = () =>
    act(
      { op: "start", path, title: input.trim() || defaultName, automatic },
      "Saving your first version…",
      "First version saved",
    );
  const cancel = (
    <button type="button" className="secondary" onClick={close}>
      Cancel
    </button>
  );
  const isNaming =
    modal &&
    (modal.type === "save" || modal.type === "rename" || modal.type === "fork");
  return (
    <div className="app">
      <TitleBar onError={fail}>
        {(folder || view.folders.length > 0) && (
          <>
            <div className="divider" />
            <button
              className="folder-select"
              aria-label={
                "Choose folder, " + (folder ? nameOf(folder.path) : "Folders")
              }
              onClick={() => open({ type: "folder" })}
              title={folder?.path ?? "Folders"}
            >
              <Folder className="folder-yellow" />
              <strong>{folder ? nameOf(folder.path) : "Folders"}</strong>
              <ChevronDown />
            </button>
          </>
        )}
        <div className="grow" />
        {folder && (
          <>
            <div className="auto-control" title={autoHint}>
              <span>
                Auto-save{" "}
                {!folder.automatic ? "off" : view.warning ? "paused" : "on"}
              </span>{" "}
              {autoSwitch}
            </div>
            <button
              className="primary"
              aria-keyshortcuts="Control+S"
              title={
                (hasBranches ? "Save to " + folder.active : "Save version") +
                " (Ctrl+S)"
              }
              onClick={() => open({ type: "save" })}
            >
              <Plus />
              Save version
            </button>
          </>
        )}
        <button
          className="secondary settings"
          aria-label="Settings"
          title="Settings"
          onClick={() => open({ type: "settings" })}
        >
          <Settings2 />
          <span>Settings</span>
        </button>
      </TitleBar>
      {!modal && banner}
      {view.warning && folder?.automatic && (
        <div className="alert" role="alert">
          <CircleAlert />
          {view.warning}
        </div>
      )}
      {folder ? (
        <HistoryView
          key={key}
          view={view}
          selected={selected}
          select={select}
          findButton={findButton}
          open={open}
          copy={copy}
        />
      ) : (
        <main className="welcome">
          <div className={"intro " + (path ? "ready" : "")}>
            {!path && <WelcomeArt />}
            <h1>
              {path
                ? "Save your first version"
                : "Keep a history of your folder"}
            </h1>
            {path ? (
              <>
                <button
                  className="target"
                  onClick={pick}
                  title={path}
                  aria-label={"Choose another folder. Selected folder " + path}
                >
                  <Folder className="folder-yellow" />
                  <span>
                    <strong>{nameOf(path)}</strong>
                    <small>{path}</small>
                  </span>
                  <ChevronDown />
                </button>
                <p>
                  Save the files in this folder as they are now. Future versions
                  reuse unchanged files to save space.
                </p>
                <label className="field first">
                  <span>
                    Version name <small>(optional)</small>
                  </span>
                  <input
                    className="first-name"
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        void firstSave();
                      }
                    }}
                    placeholder="First version"
                    aria-label="Version name"
                    maxLength={80}
                    value={input}
                    onChange={(e) => type(e.target.value)}
                  />
                </label>
                <div className="enable">
                  <div>
                    <strong>Automatic saves</strong>
                    <small>
                      After 20 seconds without edits, while the app runs
                    </small>
                  </div>
                  <Toggle
                    label="Automatic saves"
                    on={automatic}
                    change={setAutomatic}
                  />
                </div>
                <div className="buttons">
                  <button className="secondary" onClick={() => navigate()}>
                    Cancel
                  </button>
                  <button className="primary" onClick={firstSave}>
                    <Plus />
                    Save first version
                  </button>
                </div>
              </>
            ) : (
              <>
                <p>
                  Choose a folder to save versions on this PC. You can compare
                  drafts and recover deleted files later.
                </p>
                <button className="primary large" onClick={pick}>
                  <FolderPlus />
                  Choose a folder
                </button>
                <small>or drop a folder here</small>
              </>
            )}
          </div>
          {!path && (
            <div className="hint">
              <MousePointer2 />
              {view.explorer ? (
                <>
                  Right-click a folder in Explorer <ChevronRight />
                  {!view.modern && (
                    <>
                      {" "}
                      Show more options <ChevronRight />
                    </>
                  )}{" "}
                  <strong>Versions</strong>
                  <ChevronRight /> Save version
                </>
              ) : (
                <button className="link" onClick={explorer}>
                  Add “Versions” to File Explorer
                </button>
              )}
            </div>
          )}
        </main>
      )}
      <footer>
        <div className="footer-left">
          <button
            onClick={() => open({ type: "settings" })}
            title="Storage for all folders"
          >
            <HardDrive />
            {folder
              ? bytes(view.storage) + " used on this PC"
              : "Stored on this PC"}
          </button>
          {toast && !modal && (
            <span className="status-message" role="status" title={toast}>
              <CheckCircle2 />
              <span>{toast}</span>
            </span>
          )}
        </div>
        {folder ? (
          <button
            className="footer-path"
            onClick={() => act({ op: "reveal" }, "", "")}
            title={folder.path}
            aria-label={"Open " + folder.path + " in File Explorer"}
          >
            <FolderOpen />
            <span>Open in File Explorer</span>
          </button>
        ) : (
          <span>
            <ShieldCheck />
            No account required
          </span>
        )}
      </footer>
      {drag && (
        <div className="drop">
          <FolderPlus />
          Drop a folder to open its history
        </div>
      )}
      {modal?.type === "folder" && (
        <Modal title="Your folders" close={close}>
          <div className="folder-list">
            {view.folders.map((f) => (
              <button key={f.id} onClick={() => navigate(f.path)}>
                <Folder className="folder-yellow" />
                <span>
                  <strong>{nameOf(f.path)}</strong>
                  <small title={f.path}>{f.path}</small>
                </span>
                {f.id === view.current && <Check />}
              </button>
            ))}
          </div>
          <div className="actions">
            {folder && (
              <button
                className="secondary"
                onClick={() => act({ op: "reveal" }, "", "")}
              >
                <FolderOpen />
                Open in Explorer
              </button>
            )}
            <button className="primary" onClick={pick}>
              <FolderPlus />
              Add folder
            </button>
          </div>
        </Modal>
      )}
      {modal?.type === "settings" && (
        <Modal title="Settings" close={close}>
          {folder && (
            <section className="setting-group">
              <h3>
                <FolderOpen />
                {nameOf(folder.path)}
              </h3>
              <div className="setting-item">
                <div>
                  <strong>Automatic saves</strong>
                  <p>{autoHint}</p>
                </div>
                {autoSwitch}
              </div>
              <div className="setting-item">
                <div>
                  <strong>Check saved versions</strong>
                  <p>Check this folder’s saved files for damage.</p>
                </div>
                <button
                  className="secondary"
                  onClick={() =>
                    guard("Checking saved data…", async () => {
                      report("");
                      const n = await run<number>(view.current, {
                        op: "verify",
                      });
                      report(
                        n +
                          " " +
                          (n === 1 ? "version" : "versions") +
                          " checked. No damage found.",
                      );
                    })
                  }
                >
                  Verify
                </button>
              </div>
              {checked && (
                <p role="status" className="verified">
                  <ShieldCheck />
                  {checked}
                </p>
              )}
            </section>
          )}
          <section className="setting-group">
            <h3>
              <HardDrive />
              On this PC
            </h3>
            <div className="setting-item">
              <div>
                <strong>{bytes(view.storage)} used by all folders</strong>
                <p>
                  Checkpoint keeps named versions and the last {view.limit}{" "}
                  automatic saves{hasBranches ? " per branch" : ""}, plus one
                  per day for a week. Keep a separate backup in case this drive
                  fails.
                </p>
              </div>
            </div>
            <div className="setting-item">
              <div>
                <strong>Versions in File Explorer</strong>
                <p>
                  Right-click a folder
                  {!view.modern && " and select Show more options"}, then open
                  Versions.
                </p>
              </div>
              <Toggle
                label="Versions in File Explorer"
                on={view.explorer}
                change={explorer}
              />
            </div>
          </section>
          {banner}
          <div className="actions">
            {folder && (
              <button
                className="danger-text left"
                onClick={() => open({ type: "forget" })}
              >
                Remove folder history
              </button>
            )}
            <button className="primary" onClick={close}>
              Done
            </button>
          </div>
        </Modal>
      )}
      {isNaming && folder && (
        <Modal
          title={
            modal.type === "fork"
              ? "Create a branch"
              : modal.type === "rename"
                ? "Name this version"
                : "Save a version"
          }
          close={close}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (modal.type === "save")
                void act(
                  { op: "save", title: input.trim() || defaultName },
                  "Saving version…",
                  "Version saved",
                );
              if (modal.type === "rename")
                void act(
                  { op: "rename", id: modal.version.id, title: input },
                  "Naming version…",
                  "Version kept",
                );
              if (modal.type === "fork")
                void act(
                  { op: "fork", id: modal.version.id, name: input },
                  "Creating branch…",
                  "Branch created. Switch to it to start editing.",
                );
            }}
          >
            {modal.type === "fork" ? (
              <p>
                Start from <strong>{modal.version.label}</strong>. The new
                branch shares its files with this version. Switch to the branch
                when you’re ready to edit.
              </p>
            ) : (
              <p>
                {modal.type === "save" ? (
                  <>
                    Save the files in <strong>{nameOf(folder.path)}</strong> as
                    they are now
                    {hasBranches && (
                      <>
                        {" "}
                        on <strong>{folder.active}</strong>
                      </>
                    )}
                    .
                  </>
                ) : (
                  "Named versions are kept until you delete them."
                )}
              </p>
            )}
            <label className="field">
              {modal.type === "fork" ? (
                "Branch name"
              ) : modal.type === "save" ? (
                <span>
                  Version name <small>(optional)</small>
                </span>
              ) : (
                "Version name"
              )}
              <input
                required={modal.type !== "save"}
                placeholder={
                  modal.type === "fork" ? "Try a different layout" : defaultName
                }
                value={input}
                maxLength={80}
                onChange={(e) => type(e.target.value)}
              />
            </label>
            {banner}
            <div className="actions">
              {cancel}
              <button
                className="primary"
                disabled={modal.type !== "save" && !input.trim()}
              >
                {modal.type === "fork" ? (
                  <>
                    <GitBranch />
                    Create branch
                  </>
                ) : modal.type === "rename" ? (
                  "Save name"
                ) : (
                  <>
                    <Plus />
                    Save version
                  </>
                )}
              </button>
            </div>
          </form>
        </Modal>
      )}
      {modal?.type === "chooseDelete" && folder && (
        <Modal title="Delete a version" close={close}>
          <p>
            Choose an older version to delete
            {hasBranches && (
              <>
                {" "}
                from <strong>{folder.active}</strong>
              </>
            )}
            . Checkpoint always keeps the latest version.
          </p>
          <div className="folder-list">
            {view.versions
              .filter((v) => v.branch === folder.active)
              .slice(1)
              .map((v) => (
                <button
                  key={v.id}
                  onClick={() => open({ type: "delete", version: v })}
                >
                  <History />
                  <span>
                    <strong>{v.label}</strong>
                    <small>{timestamp(v.stamp)}</small>
                  </span>
                  <Trash2 />
                </button>
              ))}
          </div>
          {view.versions.filter((v) => v.branch === folder.active).length ===
            1 && (
            <p>
              There are no older versions. You can remove the entire history in
              Settings.
            </p>
          )}
          <div className="actions">{cancel}</div>
        </Modal>
      )}
      {previewDialog?.type === "file" && (
        <Comparison
          folder={view.current}
          row={previewDialog.row}
          version={previewDialog.version}
          base={previewDialog.base}
          errorBanner={modal?.type === "file" && banner}
          copy={copy}
          close={close}
          restore={(v) =>
            open({
              type: "restore",
              version: v,
              file: previewDialog.row.path,
              returnTo: previewDialog,
            })
          }
        />
      )}
      {previewDialog?.type === "find" && folder && (
        <Finder
          view={view}
          initialBranch={previewDialog.branch}
          initialQuery={previewDialog.query}
          open={(d) => open({ ...d, returnTo: previewDialog })}
          copy={copy}
          close={close}
          error={modal?.type === "find" && banner}
        />
      )}
      {modal?.type === "restore" && folder && (
        <ConfirmRestore
          clearError={() => fail("")}
          d={modal}
          view={view}
          close={() => (modal.returnTo ? open(modal.returnTo) : close())}
          error={banner}
          copy={copy}
          apply={(expected) =>
            act(
              {
                op: "restore",
                id: modal.version.id,
                file: modal.file,
                switch: modal.switch,
                expected,
              },
              "Verifying and restoring…",
              modal.switch
                ? "Switched to " + modal.switch
                : modal.file
                  ? "File restored"
                  : "Folder restored",
            )
          }
        />
      )}
      {(modal?.type === "delete" ||
        modal?.type === "forget" ||
        modal?.type === "removeBranch") &&
        folder && (
          <Modal
            title={
              modal.type === "delete"
                ? "Delete this version?"
                : modal.type === "forget"
                  ? "Remove folder history?"
                  : "Delete this branch?"
            }
            close={close}
          >
            <p>
              {modal.type === "delete" ? (
                <>
                  Permanently delete <strong>{modal.version.label}</strong>
                  {hasBranches && <> from {modal.version.branch}</>}?
                </>
              ) : modal.type === "forget" ? (
                <>
                  Permanently delete every version and branch of{" "}
                  <strong>{folder.path}</strong> and stop tracking this folder?
                </>
              ) : (
                <>
                  Permanently delete <strong>{modal.name}</strong> and every
                  version on that branch?
                </>
              )}
            </p>
            <p>Your working files stay in place. You can’t undo this.</p>
            {banner}
            <div className="actions">
              {cancel}
              <button
                className="danger"
                onClick={() =>
                  act(
                    modal.type === "delete"
                      ? { op: "delete", id: modal.version.id }
                      : {
                          op: "forget",
                          branch:
                            modal.type === "removeBranch"
                              ? modal.name
                              : undefined,
                        },
                    "Freeing unused storage…",
                    "History updated",
                  )
                }
              >
                <Trash2 />
                {modal.type === "forget"
                  ? "Remove history"
                  : modal.type === "delete"
                    ? "Delete version"
                    : "Delete branch"}
              </button>
            </div>
          </Modal>
        )}
      {busy && <Busy label={busy} />}
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
