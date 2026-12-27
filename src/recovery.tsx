import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  ArrowLeft,
  ChevronRight,
  Copy,
  FileSearch,
  FolderOpen,
  History,
  LoaderCircle,
  RotateCcw,
  Search,
  ShieldCheck,
} from "lucide-react";
import {
  branchList,
  type Impact,
  type Preview,
  type SavedFile,
  type Version,
  type View,
  bytes,
  countFiles,
  nameOf,
  run,
  timestamp,
} from "./data";
import { FileIcon, Modal, Pane } from "./ui";
import type { Dialog } from "./history";

export type CopyAction = (version: Version, path?: string) => Promise<void>;

function Waiting({ text }: { text: string }) {
  return (
    <div role="status" className="waiting">
      <LoaderCircle className="spin" />
      {text}
    </div>
  );
}

export function Finder({
  view,
  initialBranch,
  initialQuery,
  open,
  copy,
  close,
  error,
}: {
  view: View;
  initialBranch?: string;
  initialQuery?: string;
  open: (d: Extract<Dialog, { type: "restore" }>) => void;
  copy: CopyAction;
  close: () => void;
  error: ReactNode;
}) {
  const [files, setFiles] = useState<SavedFile[]>();
  const [problem, warn] = useState("");
  const [query, change] = useState(initialQuery ?? "");
  const [missing, filter] = useState(false);
  const [file, pick] = useState<SavedFile>();
  const [index, setIndex] = useState(0);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [limit, more] = useState(80);
  const folder = view.folders.find((f) => f.id === view.current)!;
  const branches = branchList(view);
  const [branch, setBranch] = useState(initialBranch ?? folder.active);
  const version = view.versions.find(
    (v) => v.id === file?.revisions[index]?.[0],
  );
  function getPreview(id: number, path: string) {
    return run<Preview>(view.current, {
      op: "preview",
      id,
      path,
    });
  }
  useEffect(() => {
    let live = true;
    setFiles(undefined);
    warn("");
    run<SavedFile[]>(view.current, { op: "findFiles", branch })
      .then((data) => {
        if (live) setFiles(data);
      })
      .catch((e) => {
        if (live) warn(String(e));
      });
    return () => {
      live = false;
    };
  }, [view.current, branch]);
  useEffect(() => {
    if (!file || !version) return;
    let live = true;
    setPreview(null);
    warn("");
    getPreview(version.id, file.path)
      .then((data) => {
        if (live) setPreview(data);
      })
      .catch((e) => {
        if (live) warn(String(e));
      });
    return () => {
      live = false;
    };
  }, [file, version?.id]);
  const shown = useMemo(
    () =>
      files?.filter(
        (f) =>
          (!missing || f.missing) &&
          f.path.toLocaleLowerCase().includes(query.toLocaleLowerCase().trim()),
      ),
    [files, missing, query],
  );
  const back = () => {
    pick(undefined);
    setIndex(0);
    warn("");
  };
  return (
    <Modal
      wide
      title={file ? nameOf(file.path) : "Recover a file"}
      close={close}
    >
      {file && version ? (
        <div className="recover-preview">
          <button className="link" onClick={back}>
            <ArrowLeft />
            Back to results
          </button>
          <p className="full-path">{file.path}</p>
          <label className="field">
            Saved copy
            <select
              autoFocus
              value={index}
              onChange={(e) => {
                setPreview(null);
                setIndex(Number(e.target.value));
              }}
            >
              {file.revisions.map(([id, size], i) => {
                const v = view.versions.find((it) => it.id === id);
                return (
                  v && (
                    <option key={id} value={i}>
                      {v.label} · {timestamp(v.stamp)} · {bytes(size)}
                    </option>
                  )
                );
              })}
            </select>
          </label>
          {preview?.format === "document" && (
            <p>
              Word text preview. The recovered copy includes the original
              formatting and images.
            </p>
          )}
          {!problem && (
            <div
              key={version.id}
              className="preview compact"
              tabIndex={0}
              role="region"
              aria-label="Saved file preview"
            >
              <Pane
                preview={preview}
                size={file.revisions[index][1]}
                path={file.path}
              />
            </div>
          )}
          <div className="actions">
            <button
              className="secondary"
              onClick={() =>
                open({ type: "restore", version, file: file.path })
              }
            >
              <RotateCcw />
              Restore to folder
            </button>
            <button
              className="primary"
              onClick={() => copy(version, file.path)}
            >
              <Copy />
              Save a copy
            </button>
          </div>
        </div>
      ) : (
        <>
          <p>
            Search saved versions of <strong>{nameOf(folder.path)}</strong>.
            Choose a file to see its earlier drafts.
          </p>
          {branches.length > 1 && (
            <label className="field">
              Branch to search
              <select
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
              >
                {branches.map((b) => (
                  <option key={b} value={b}>
                    {b}
                    {b === folder.active ? " (active)" : ""}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="finder-controls">
            <label className="search">
              <Search />
              <input
                autoFocus
                aria-label="Search all versions"
                placeholder="File name or folder path"
                value={query}
                onChange={(e) => {
                  change(e.target.value);
                  more(80);
                }}
              />
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={missing}
                onChange={(e) => filter(e.target.checked)}
              />
              Missing files only
            </label>
          </div>
          {!files && !problem && <Waiting text="Searching saved versions…" />}
          {shown && (
            <div className="results">
              <p role="status">{countFiles(shown.length)} found</p>
              {shown.slice(0, limit).map((f) => (
                <button className="result" key={f.path} onClick={() => pick(f)}>
                  <FileIcon path={f.path} />
                  <span className="file-name">
                    <strong>{nameOf(f.path)}</strong>
                    <small>
                      {f.path.includes("/")
                        ? f.path.slice(0, f.path.lastIndexOf("/"))
                        : nameOf(folder.path)}
                    </small>
                  </span>
                  {f.missing && <span className="badge removed">Missing</span>}
                  <small>
                    {f.revisions.length}{" "}
                    {f.revisions.length === 1 ? "draft" : "drafts"}
                  </small>
                  <ChevronRight />
                </button>
              ))}
              {shown.length > limit && (
                <button className="link more" onClick={() => more(limit + 80)}>
                  Show more files
                </button>
              )}
              {!shown.length && (
                <div className="quiet">
                  <FileSearch />
                  <strong>
                    {missing ? "No missing files found" : "No matching files"}
                  </strong>
                  <p>
                    {missing
                      ? "Clear “Missing files only” to see every saved file."
                      : branches.length > 1
                        ? "Try a different name or check another branch."
                        : "Try a different name or part of the folder path."}
                  </p>
                </div>
              )}
            </div>
          )}
        </>
      )}
      {problem && <p role="alert">{problem}</p>}
      {error}
    </Modal>
  );
}

export function ConfirmRestore({
  view,
  d,
  close,
  apply,
  clearError,
  copy,
  error,
}: {
  view: View;
  d: Extract<Dialog, { type: "restore" }>;
  close: () => void;
  clearError: () => void;
  apply: (fp?: number[]) => void;
  copy: CopyAction;
  error: ReactNode;
}) {
  const { version, file } = d;
  const hasBranches = branchList(view).length > 1;
  const [impact, set] = useState<Impact>();
  const [problem, warn] = useState("");
  const [restart, retry] = useState(0);
  const folder = view.folders.find((f) => f.id === view.current)!;
  useEffect(() => {
    if (file) return;
    let live = true;
    set(undefined);
    warn("");
    run<Impact>(view.current, { op: "impact", id: version.id })
      .then((data) => {
        if (live) set(data);
      })
      .catch((e) => {
        if (live) warn(String(e));
      });
    return () => {
      live = false;
    };
  }, [view.current, version.id, file, restart]);
  const empty = !!impact && !impact.changes.length && !impact.folders;
  return (
    <Modal
      title={
        file
          ? "Restore this file?"
          : d.switch
            ? "Switch branches?"
            : "Restore this version?"
      }
      close={close}
    >
      <div className="source">
        <History />
        <span>
          <strong>{version.label}</strong>
          <small>
            {timestamp(version.stamp)}
            {hasBranches && " · " + version.branch}
          </small>
        </span>
      </div>
      {file ? (
        <p>
          Put <strong>{file}</strong> back in{" "}
          <strong>{nameOf(folder.path)}</strong>. An existing file at this path
          will be replaced.
        </p>
      ) : (
        <>
          <p>
            {d.switch ? (
              <>
                Switch <strong>{nameOf(folder.path)}</strong> from{" "}
                <strong>{folder.active}</strong> to <strong>{d.switch}</strong>.
              </>
            ) : (
              <>
                Restore <strong>{nameOf(folder.path)}</strong>
                {hasBranches && " on " + folder.active} to this saved version.
              </>
            )}
          </p>
          {problem ? (
            <p role="alert">{problem}</p>
          ) : !impact ? (
            <Waiting text="Checking files on disk…" />
          ) : empty ? (
            <p role="status">The working files already match this version.</p>
          ) : (
            <div
              className="impact"
              tabIndex={0}
              role="region"
              aria-label="Changes to the working folder"
            >
              {(["removed", "edited", "added"] as const).map((kind) => {
                const items = impact.changes.filter((r) => r.status === kind);
                return (
                  items.length > 0 && (
                    <details
                      key={kind}
                      open={kind === "removed" || impact.changes.length <= 6}
                    >
                      <summary className={kind}>
                        {
                          {
                            removed: "Remove",
                            edited: "Replace",
                            added: "Bring back",
                          }[kind]
                        }{" "}
                        {countFiles(items.length)}
                      </summary>
                      {items.map((item) => (
                        <p key={item.path}>{item.path}</p>
                      ))}
                    </details>
                  )
                );
              })}
              {impact.folders > 0 && (
                <p>
                  {impact.folders} folder{" "}
                  {impact.folders === 1 ? "change" : "changes"}
                </p>
              )}
            </div>
          )}
        </>
      )}
      {(!empty || d.switch) && !problem && (
        <p className="safety">
          <ShieldCheck />
          Save and close open files first. Checkpoint keeps a safety copy of
          your current files.
        </p>
      )}
      {error}
      {!file && (error || problem) && (
        <button
          className="link"
          onClick={() => {
            clearError();
            retry(restart + 1);
          }}
        >
          Check files again
        </button>
      )}
      <div className="actions">
        {!d.switch && (
          <button className="link left" onClick={() => copy(version, file)}>
            <FolderOpen />
            Save a copy
          </button>
        )}
        <button className="secondary" onClick={close}>
          {empty && !d.switch ? "Close" : "Cancel"}
        </button>
        {(!empty || d.switch) && (
          <button
            className="primary"
            disabled={!file && (!impact || !!error)}
            onClick={() => apply(impact?.fingerprint)}
          >
            {d.switch
              ? "Switch branch"
              : file
                ? "Restore file"
                : "Restore this version"}
          </button>
        )}
      </div>
    </Modal>
  );
}
