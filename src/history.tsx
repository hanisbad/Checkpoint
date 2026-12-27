import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownToLine,
  CalendarDays,
  Check,
  ChevronDown,
  CircleAlert,
  Columns2,
  Ellipsis,
  Eye,
  FolderOpen,
  GitBranch,
  GitFork,
  History,
  LoaderCircle,
  MoreHorizontal,
  Pencil,
  RotateCcw,
  Search,
  Trash2,
  FileSearch,
  Copy,
  FilePlus2,
  FilePenLine,
  FileMinus2,
} from "lucide-react";
import {
  type Change,
  type Version,
  type View,
  branchList,
  bytes,
  countFiles,
  day,
  nameOf,
  run,
  status,
  time,
  timestamp,
} from "./data";
import { FileIcon } from "./ui";

type FileDialog =
  | { type: "find"; branch?: string; query?: string }
  | { type: "file"; row: Change; version: Version; base?: Version };
export type Dialog =
  | FileDialog
  | { type: "settings" }
  | { type: "folder" }
  | { type: "save" }
  | { type: "forget" }
  | { type: "chooseDelete" }
  | {
      type: "restore";
      version: Version;
      file?: string;
      switch?: string;
      returnTo?: FileDialog;
    }
  | { type: "rename"; version: Version }
  | { type: "delete"; version: Version }
  | { type: "fork"; version: Version }
  | { type: "removeBranch"; name: string };
type Props = {
  view: View;
  selected: number;
  select: (id: number) => void;
  open: (d: Dialog) => void;
  copy: (version: Version) => void;
  findButton: React.Ref<HTMLButtonElement>;
};
function MenuItem({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    function away(e: Event) {
      if (ref.current && !ref.current.contains(e.target as Node))
        ref.current.open = false;
    }
    function escape(e: KeyboardEvent) {
      if (ref.current?.open && e.key === "Escape") {
        ref.current.open = false;
        ref.current.querySelector("summary")?.focus();
      }
    }
    function pick(e: MouseEvent) {
      if (
        ref.current &&
        e.target instanceof Element &&
        e.target.closest(".pop button")
      )
        ref.current.open = false;
    }
    document.addEventListener("click", pick);
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", escape);
      document.removeEventListener("click", pick);
    };
  }, []);
  return (
    <details className="menu" ref={ref}>
      <summary
        aria-label={label}
        title={label}
        className="secondary more-button"
      >
        <MoreHorizontal />
        More
      </summary>
      <div className="pop">{children}</div>
    </details>
  );
}
export default function HistoryView({
  view,
  selected,
  select,
  open,
  copy,
  findButton,
}: Props) {
  const { current, versions } = view;
  const folder = view.folders.find((f) => f.id === current)!;
  const [branch, setBranch] = useState(
    versions.find((v) => v.id === selected)?.branch ?? folder.active,
  );
  const [date, setDate] = useState("All days");
  const [summary, setSummary] = useState(false);
  const [baseline, setBase] = useState<number>();
  const [all, setAll] = useState<boolean>();
  const [query, search] = useState("");
  const [limit, setLimit] = useState(120);
  const [rows, setRows] = useState<Change[]>();
  const [error, fail] = useState("");
  const [revision, retry] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const branches = branchList(view);
  const actualBranch = branches.includes(branch) ? branch : folder.active;
  const timeline = versions.filter((v) => v.branch === actualBranch);
  const days = [...new Set(timeline.map((v) => day(v.stamp)))];
  const dateFilter = days.includes(date) ? date : "All days";
  const filtered =
    dateFilter === "All days"
      ? timeline
      : timeline.filter((v) => day(v.stamp) === dateFilter);
  const isSummary = summary && dateFilter !== "All days";
  const version =
    (!isSummary && filtered.find((v) => v.id === selected)) || filtered[0];
  const previous =
    timeline[timeline.indexOf(isSummary ? filtered.at(-1)! : version) + 1];
  const base =
    baseline === 0
      ? undefined
      : (versions.find((v) => v.id === baseline && v.id !== version.id) ??
        previous);
  const live = actualBranch === folder.active;
  const head = timeline[0];
  const firstSave = versions.length === 1 && !isSummary;
  const useAll = firstSave || (all ?? (!base && !isSummary));
  const id = version.id,
    baseId = base?.id;
  function reset() {
    setBase(undefined);
    setSummary(false);
    search("");
    setAll(undefined);
  }
  function pick(id: number) {
    reset();
    select(id);
  }
  function chooseBranch(name: string) {
    setBranch(name);
    setDate("All days");
    pick(0);
  }
  function chooseDate(d: string) {
    reset();
    setDate(d);
    setSummary(d !== "All days");
    select(0);
  }
  useEffect(() => {
    let active = true;
    setRows(undefined);
    fail("");
    run<Change[]>(current, { op: "compare", id, base: baseId })
      .then((r) => {
        if (active) setRows(r);
      })
      .catch((e) => {
        if (active) fail(String(e));
      });
    return () => {
      active = false;
    };
  }, [current, id, baseId, revision]);
  useEffect(() => {
    setLimit(120);
    list.current?.scrollTo(0, 0);
  }, [query, useAll, id, baseId]);
  const { groups, changed, total, matchingUnchanged } = useMemo(() => {
    const text = query.trim().toLocaleLowerCase();
    const sections = new Map<string, Change[]>();
    if (!useAll)
      for (const name of ["edited", "removed", "added"]) sections.set(name, []);
    let matchingUnchanged = 0,
      changed = 0,
      total = 0;
    for (const row of rows ?? []) {
      if (row.status !== "same") changed++;
      if (text && !row.path.toLocaleLowerCase().includes(text)) continue;
      if (useAll && row.after === null) continue;
      if (!useAll && row.status === "same") {
        if (text) matchingUnchanged++;
        continue;
      }
      const group = useAll
        ? row.path.slice(0, row.path.lastIndexOf("/") + 1)
        : row.status;
      if (!sections.has(group)) sections.set(group, []);
      sections.get(group)!.push(row);
      total++;
    }
    return {
      groups: Array.from(sections).filter(([, items]) => items.length),
      matchingUnchanged,
      changed,
      total,
    };
  }, [rows, useAll, query]);
  function navigateHistory(event: React.KeyboardEvent<HTMLDivElement>) {
    if (
      !(event.target instanceof HTMLButtonElement) ||
      !event.target.classList.contains("point")
    )
      return;
    const points = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>("button.point"),
    );
    const index = points.indexOf(event.target);
    const target = (
      {
        ArrowDown: index + 1,
        ArrowUp: index - 1,
        Home: 0,
        End: points.length - 1,
      } as Record<string, number>
    )[event.key];
    if (target === undefined) return;
    event.preventDefault();
    if (points[target]) {
      points[target].focus();
      pick(filtered[target].id);
    }
  }
  let remaining = limit;
  return (
    <div className="workspace">
      <aside>
        <div className="side-controls">
          <button
            ref={findButton}
            className="secondary find-action"
            onClick={() => open({ type: "find", branch: actualBranch })}
            aria-keyshortcuts="Control+F"
            aria-label="Recover a file"
            title="Search all saved versions for a file (Ctrl+F)"
          >
            <FileSearch />
            Recover a file<kbd>Ctrl F</kbd>
          </button>
          <div className="side-title">
            <h2>Saved versions</h2>
            <label
              className="day-picker"
              title={"Filter by date · " + dateFilter}
            >
              <CalendarDays />
              <span>{dateFilter}</span>
              <ChevronDown />
              <select
                aria-label="Filter history by day"
                value={dateFilter}
                onChange={(e) => chooseDate(e.target.value)}
              >
                <option>All days</option>
                {days.map((d) => (
                  <option key={d}>{d}</option>
                ))}
              </select>
            </label>
          </div>
          {branches.length > 1 && (
            <div className="branch-row">
              <label className="branch">
                <GitBranch />
                <span className="branch-caption">Branch</span>
                <strong>{actualBranch}</strong>
                <ChevronDown />
                <select
                  aria-label="Browse branch"
                  value={actualBranch}
                  onChange={(e) => chooseBranch(e.target.value)}
                >
                  {branches.map((b) => (
                    <option key={b} value={b}>
                      {b}
                      {b === folder.active ? " (active)" : ""}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}
        </div>
        <div
          className="timeline"
          aria-label="Saved versions"
          role="group"
          onKeyDown={navigateHistory}
        >
          {dateFilter !== "All days" && (
            <button
              className={"day-summary " + (isSummary ? "chosen" : "")}
              onClick={() => chooseDate(dateFilter)}
            >
              <CalendarDays />
              Day summary
            </button>
          )}
          {filtered.map((v, i) => (
            <div className="moment" key={v.id}>
              {(!i || day(v.stamp) !== day(filtered[i - 1].stamp)) && (
                <div className="day">{day(v.stamp)}</div>
              )}
              <button
                className={
                  "point " +
                  (v.kind === "auto" ? "auto " : "") +
                  (v.id === id && !isSummary ? "chosen" : "")
                }
                aria-pressed={v.id === id && !isSummary}
                onClick={() => pick(v.id)}
              >
                <i aria-hidden="true" />
                <span>
                  <strong title={v.label}>{v.label}</strong>
                  <small>
                    {time(v.stamp)}
                    <b>·</b>
                    {v.kind === "safety" ? "Safety copy" : countFiles(v.files)}
                  </small>
                </span>
                {v === head && live && <em>Latest</em>}
              </button>
            </div>
          ))}
        </div>
      </aside>
      <main className="details" aria-label="Version details">
        {!live && (
          <div className="branch-notice">
            <GitBranch />
            <span>
              Browsing {actualBranch}. Your folder uses {folder.active}.
            </span>
            <button
              className="link"
              onClick={() =>
                open({ type: "restore", version: head, switch: actualBranch })
              }
            >
              Switch to branch
            </button>
            <button
              className="icon"
              aria-label="Delete branch"
              title="Delete branch"
              onClick={() => open({ type: "removeBranch", name: actualBranch })}
            >
              <Trash2 />
            </button>
          </div>
        )}
        <div className="detail-head">
          <div className="version-title">
            <h1 aria-live="polite" title={version.label}>
              {isSummary ? dateFilter + " · Day summary" : version.label}
            </h1>
            <p>
              <span>
                {isSummary
                  ? filtered.length +
                    (filtered.length === 1
                      ? " saved version"
                      : " saved versions")
                  : timestamp(version.stamp)}
              </span>
              <span>
                <b>·</b>
                {countFiles(version.files)}
                <b>·</b>
                {bytes(version.bytes)}
              </span>
            </p>
          </div>
          {!isSummary && (
            <div className="buttons">
              <button
                className="secondary"
                onClick={() => open({ type: "restore", version })}
              >
                <RotateCcw />
                Restore this version
              </button>
              <MenuItem label="More version actions">
                <button onClick={() => copy(version)}>
                  <Copy />
                  Save a copy
                </button>
                <button onClick={() => open({ type: "rename", version })}>
                  <Pencil />
                  {version.kind === "auto" ? "Name and keep" : "Rename version"}
                </button>
                <button onClick={() => open({ type: "fork", version })}>
                  <GitFork />
                  Create branch
                </button>
                {version !== head && (
                  <button
                    className="danger-text"
                    onClick={() => open({ type: "delete", version })}
                  >
                    <Trash2 />
                    Delete version
                  </button>
                )}
              </MenuItem>
            </div>
          )}
        </div>
        <div className="tabs">
          {firstSave ? (
            <h2>Files in this version</h2>
          ) : (
            <div role="group" aria-label="Files to show">
              <button
                aria-pressed={!useAll}
                className={!useAll ? "active" : ""}
                onClick={() => setAll(false)}
              >
                What changed <em>{rows ? changed : "–"}</em>
              </button>
              <button
                aria-pressed={useAll}
                className={useAll ? "active" : ""}
                onClick={() => setAll(true)}
              >
                All files <em>{version.files}</em>
              </button>
            </div>
          )}
          <div className="search">
            <Search />
            <input
              type="search"
              placeholder={useAll ? "Find a file" : "Filter changes"}
              aria-label="Find in this version"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
          </div>
        </div>
        {!useAll && (
          <div className="comparison-line">
            <span>Compared with</span>
            <label className="compare-select">
              <span>
                {base ? base.label : "the beginning of history"}
                {base &&
                  versions.some(
                    (v) => v.id !== base.id && v.label === base.label,
                  ) &&
                  " · " + timestamp(base.stamp)}
              </span>
              <ChevronDown />
              <select
                aria-label="Compare with"
                value={baseId ?? 0}
                onChange={(e) => {
                  setBase(Number(e.target.value));
                  setSummary(false);
                  setAll(false);
                  select(version.id);
                }}
              >
                <option value={0}>Beginning of history</option>
                {branches.map((b) => (
                  <optgroup key={b} label={b}>
                    {versions
                      .filter((v) => v.branch === b && v.id !== id)
                      .map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.label} · {timestamp(v.stamp)}
                        </option>
                      ))}
                  </optgroup>
                ))}
              </select>
            </label>
          </div>
        )}
        <div
          className="files"
          ref={list}
          onScroll={(e) => {
            const el = e.currentTarget;
            if (el.scrollHeight - el.scrollTop - el.clientHeight < 400)
              setLimit((n) => n + 100);
          }}
        >
          {error ? (
            <div className="quiet" role="alert">
              <CircleAlert />
              <p>{error}</p>
              <button className="link" onClick={() => retry(revision + 1)}>
                Try again
              </button>
            </div>
          ) : !rows ? (
            <div className="quiet" role="status">
              <LoaderCircle className="spin" />
              Reading files…
            </div>
          ) : !total && matchingUnchanged ? (
            <div className="quiet" role="status">
              <Search />
              <strong>No matching changes</strong>
              <p>
                {countFiles(matchingUnchanged)} in this version{" "}
                {matchingUnchanged === 1 ? "matches" : "match"} your search.
              </p>
              <button className="link" onClick={() => setAll(true)}>
                Show in All files
              </button>
            </div>
          ) : total === 0 ? (
            <div className="quiet" role="status">
              {query ? <Search /> : useAll ? <FolderOpen /> : <Check />}
              <strong>
                {query
                  ? "No matching files"
                  : useAll
                    ? "This folder was empty"
                    : "No file changes"}
              </strong>
              <p>
                {query
                  ? "Try another name or search all saved versions."
                  : useAll
                    ? "There were no files in this version."
                    : "The files match the version you’re comparing with."}
              </p>
              {query && (
                <button
                  className="link"
                  onClick={() =>
                    open({ type: "find", branch: actualBranch, query })
                  }
                >
                  Find a file in all versions
                </button>
              )}
              {!useAll && !query && (
                <button className="link" onClick={() => setAll(true)}>
                  Show all files
                </button>
              )}
            </div>
          ) : (
            groups.map(([group, items]) => {
              if (remaining <= 0) return null;
              const subset = items.slice(0, remaining);
              remaining -= subset.length;
              const Icon = useAll
                ? FolderOpen
                : group === "added"
                  ? FilePlus2
                  : group === "edited"
                    ? FilePenLine
                    : FileMinus2;
              const heading = useAll
                ? group.slice(0, -1) || nameOf(folder.path)
                : status[items[0].status];
              return (
                <details
                  className="file-group"
                  key={JSON.stringify([group, useAll, id, baseId, query])}
                  open
                >
                  <summary className={useAll ? "" : group}>
                    <ChevronDown />
                    <Icon />
                    <span title={heading}>{heading}</span>
                    <small>{items.length}</small>
                  </summary>
                  {subset.map((row) => {
                    const name = nameOf(row.path);
                    const source = row.after !== null ? version : base!;
                    const preview = () =>
                      open({
                        type: "file",
                        row,
                        version,
                        base: useAll || row.before === null ? undefined : base,
                      });
                    const [action, ActionIcon] = useAll
                      ? (["Restore file", History] as const)
                      : row.status === "removed"
                        ? (["Recover file", ArrowDownToLine] as const)
                        : row.status === "edited"
                          ? (["Compare", Columns2] as const)
                          : (["Preview", Eye] as const);
                    const restore = useAll || row.status === "removed";
                    return (
                      <div key={row.path} className="file-row table-row">
                        <button
                          className="file-info"
                          onClick={preview}
                          title={"Preview " + row.path}
                        >
                          <FileIcon path={row.path} />
                          <span>
                            <strong>{name}</strong>
                            {!useAll && row.path !== name && (
                              <small>
                                {row.path.slice(0, -name.length - 1)}
                              </small>
                            )}
                          </span>
                        </button>
                        <span className="size">
                          {bytes(row.after ?? row.before!)}
                        </span>
                        <button
                          className="restore-file"
                          title={action + " " + row.path}
                          aria-label={action + " " + row.path}
                          onClick={
                            restore
                              ? () =>
                                  open({
                                    type: "restore",
                                    version: source,
                                    file: row.path,
                                  })
                              : preview
                          }
                        >
                          <ActionIcon />
                          {action}
                        </button>
                      </div>
                    );
                  })}
                </details>
              );
            })
          )}
          {total > limit && (
            <button className="link more" onClick={() => setLimit(limit + 120)}>
              <Ellipsis />
              Show more files
            </button>
          )}
        </div>
      </main>
    </div>
  );
}
