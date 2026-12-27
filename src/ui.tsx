import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Archive,
  AudioLines,
  Box,
  Braces,
  ChevronDown,
  ChevronUp,
  Copy,
  File,
  FileImage,
  FileSpreadsheet,
  FileText,
  Film,
  Folder,
  History,
  LoaderCircle,
  Presentation,
  X,
} from "lucide-react";
import { diffLines } from "diff";
import {
  type Change,
  type Preview,
  type Version,
  bytes,
  nameOf,
  run,
  timestamp,
} from "./data";

export function Toggle({
  label,
  on,
  change,
}: {
  label: string;
  on: boolean;
  change: (v: boolean) => void;
}) {
  return (
    <button
      className="toggle"
      role="switch"
      aria-label={label}
      aria-checked={on}
      onClick={() => change(!on)}
    >
      <span />
    </button>
  );
}
export function Modal({
  title,
  children,
  close,
  wide = false,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    dialog
      .querySelector<HTMLInputElement>("input:not([type=checkbox])")
      ?.focus();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className={wide ? "wide" : ""}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === ref.current) {
          const box = ref.current.getBoundingClientRect();
          if (
            e.clientX < box.left ||
            e.clientX > box.right ||
            e.clientY < box.top ||
            e.clientY > box.bottom
          )
            close();
        }
      }}
    >
      <div className="modal-head">
        <h2 title={title}>{title}</h2>
        <button className="icon" aria-label="Close" onClick={close}>
          <X />
        </button>
      </div>
      {children}
    </dialog>
  );
}

export function WelcomeArt() {
  return (
    <svg aria-hidden viewBox="0 0 180 144" className="art">
      <path
        fill="#E79821"
        d="M14 37q0-11 11-11h38q6 0 11 5l10 10h70q12 0 12 12v63H14z"
      />
      <rect
        x="34"
        y="13"
        width="99"
        height="95"
        rx="8"
        fill="#B7D1FA"
        transform="rotate(-9 84 61)"
      />
      <rect
        x="47"
        y="12"
        width="98"
        height="91"
        rx="8"
        fill="#fff"
        stroke="#CFDBEC"
        strokeWidth="2"
        transform="rotate(6 96 58)"
      />
      <path
        d="m64 29 55 6m-56 5 32 3"
        stroke="#B9CBE5"
        strokeWidth="5"
        strokeLinecap="round"
      />
      <path
        fill="#FFCB53"
        d="M10 69q-1-11 11-11h138q12 0 11 11l-5 52q-1 11-13 11H28q-12 0-13-11z"
      />
      <path
        d="M103 82a19 19 0 1 0 0 26"
        fill="none"
        stroke="#7A4908"
        strokeWidth="7"
        strokeLinecap="round"
      />
      <circle cx="89" cy="95" r="6" fill="#7A4908" />
    </svg>
  );
}

export function FileIcon({ path }: { path: string }) {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  let Icon = File,
    color = "muted";
  if (/^(png|gif|jpg|jpeg|webp|svg|heic|psd|avif|tiff|bmp)$/.test(ext)) {
    Icon = FileImage;
    color = "purple";
  } else if (/^(mov|mkv|avi|mp4|webm|prproj)$/.test(ext)) {
    Icon = Film;
    color = "pink";
  } else if (/^(wav|mp3|flac|aif|ogg|als|midi)$/.test(ext)) {
    Icon = AudioLines;
    color = "pink";
  } else if (/^(xls[xm]?|csv|tsv|ods)$/.test(ext)) {
    Icon = FileSpreadsheet;
    color = "green";
  } else if (/^(docx?|txt|pdf|md|rtf|odt)$/.test(ext)) {
    Icon = FileText;
    color = ext === "pdf" ? "red" : "blue";
  } else if (
    /^(tsx?|jsx?|json|html|css|py|rs|toml|xml|cpp|go|java)$/.test(ext)
  ) {
    Icon = Braces;
    color = "indigo";
  } else if (/^(rar|7z|tar|zip|gz)$/.test(ext)) {
    Icon = Archive;
    color = "gold";
  } else if (/^(pptx?|key)$/.test(ext)) {
    Icon = Presentation;
    color = "gold";
  } else if (/^(blend|obj|fbx|glb|stl)$/.test(ext)) {
    Icon = Box;
    color = "purple";
  }
  return (
    <span className={"file-icon " + color}>
      <Icon />
    </span>
  );
}

export function Pane({
  preview,
  size,
  path,
}: {
  preview: Preview | null;
  size: number | null;
  path: string;
}) {
  if (size === null)
    return (
      <div className="unavailable">
        <Folder />
        File absent
      </div>
    );
  if (!preview)
    return (
      <div className="unavailable">
        <LoaderCircle className="spin" />
      </div>
    );
  if (preview.format === "image")
    return (
      <div className="image">
        <img src={preview.data} alt={nameOf(path)} />
      </div>
    );
  if (preview.format === "document")
    return <pre className="paper">{preview.data}</pre>;
  if (preview.format === "text")
    return <pre>{preview.data || "Empty file"}</pre>;
  return (
    <div className="unavailable">
      <FileIcon path={path} />
      {bytes(size)}
      <small>Preview unavailable</small>
      {path.toLowerCase().endsWith(".docx") && (
        <p>
          This Word file may be incomplete, protected or too large to preview.
          Try another saved copy.
        </p>
      )}
    </div>
  );
}

export function Comparison({
  errorBanner,
  folder,
  row,
  base,
  version,
  restore,
  copy,
  close,
}: {
  errorBanner: ReactNode;
  folder: number;
  row: Change;
  base?: Version;
  version: Version;
  restore: (v: Version) => void;
  copy: import("./recovery").CopyAction;
  close: () => void;
}) {
  const [previews, set] = useState<(Preview | null)[]>([null, null]);
  const [error, fail] = useState("");
  useEffect(() => {
    let live = true;
    Promise.all(
      [base, version].map((v, i) =>
        v && (i ? row.after : row.before) != null
          ? run<Preview>(folder, { op: "preview", id: v.id, path: row.path })
          : null,
      ),
    )
      .then((p) => {
        if (live) set(p);
      })
      .catch((e) => {
        if (live) fail(String(e));
      });
    return () => {
      live = false;
    };
  }, [folder, base, version, row.path, row.before, row.after]);
  const [old, now] = previews;
  const paper = old?.format === "document" || now?.format === "document";
  const container = useRef<HTMLDivElement>(null);
  const [position, goTo] = useState(0);
  const comparable =
    old &&
    now &&
    (old.format === "text" || old.format === "document") &&
    now.format === old.format &&
    row.status === "edited";
  const diff = useMemo(() => {
    if (!comparable || old.data === now.data) return;
    const parts = diffLines(old.data, now.data, {
      timeout: 100,
      maxEditLength: 2000,
    });
    if (!parts) return;
    // Adjacent removed and added spans describe one replacement. Leave an
    // anchor on the other side for pure insertions and deletions.
    const blocks: { before: string; after: string; index?: number }[] = [];
    let count = 0;
    for (const part of parts) {
      if (!part.added && !part.removed) {
        blocks.push({ before: part.value, after: part.value });
        continue;
      }
      let block = blocks.at(-1);
      if (block?.index === undefined) {
        block = { before: "", after: "", index: count++ };
        blocks.push(block);
      }
      if (part.added) block.after += part.value;
      else block.before += part.value;
    }
    return { blocks, count };
  }, [old, now, comparable]);
  function reveal(index: number) {
    for (const mark of container.current?.querySelectorAll<HTMLElement>(
      `[data-change="${index}"]`,
    ) ?? []) {
      const pane = mark.closest<HTMLElement>(".preview")!;
      // Only scroll the two file panes. Preserve the dialog and keyboard focus.
      pane.scrollTop +=
        mark.getBoundingClientRect().top -
        pane.getBoundingClientRect().top -
        pane.clientHeight * 0.25;
    }
  }
  useLayoutEffect(() => {
    if (diff?.count) reveal(position);
  }, [diff, position]);
  return (
    <Modal wide title={nameOf(row.path)} close={close}>
      {row.path !== nameOf(row.path) && <p className="path">{row.path}</p>}
      {errorBanner}
      {comparable && old.data === now.data ? (
        <p className="compare-note" role="status">
          The text matches. Formatting, images or document details may have
          changed. Save a copy of each version to compare them in Word.
        </p>
      ) : comparable && !diff ? (
        <p role="status">
          Too many edits to highlight. Both saved drafts are shown below.
        </p>
      ) : (
        (paper || diff) && (
          <div className="compare-tools">
            {paper && (
              <small>
                Text preview only. Restoring keeps the full Word document.
              </small>
            )}
            {diff && diff.count > 0 && (
              <div
                className="changes-nav"
                role="group"
                aria-label="Text changes"
              >
                <button
                  className="icon"
                  title="Previous change"
                  aria-label="Previous change"
                  disabled={position === 0}
                  onClick={() => goTo(position - 1)}
                >
                  <ChevronUp />
                </button>
                <button
                  className="link"
                  title="Show this change in both drafts"
                  onClick={() => reveal(position)}
                >
                  <span aria-live="polite">
                    Change {position + 1} of {diff.count}
                  </span>
                </button>
                <button
                  className="icon"
                  title="Next change"
                  aria-label="Next change"
                  disabled={position + 1 === diff.count}
                  onClick={() => goTo(position + 1)}
                >
                  <ChevronDown />
                </button>
              </div>
            )}
          </div>
        )
      )}
      {error ? (
        <p role="alert">{error}</p>
      ) : (
        <div ref={container} className={"comparison " + (base ? "" : "single")}>
          {[base, version].map(
            (v, i) =>
              v && (
                <section key={v.id}>
                  <div className="compare-label">
                    <strong>{v.label}</strong>
                    <small>
                      {timestamp(v.stamp)} ·{" "}
                      {(i ? row.after : row.before) === null
                        ? "Absent"
                        : bytes((i ? row.after : row.before)!)}
                    </small>
                  </div>
                  <div
                    className="preview"
                    role="region"
                    aria-label={"Preview of " + v.label}
                    tabIndex={0}
                  >
                    {diff ? (
                      <pre className={paper ? "paper" : ""}>
                        {diff.blocks.map((block, n) => {
                          const text = i ? block.after : block.before;
                          if (block.index === undefined) return text;
                          return (
                            <span
                              key={n}
                              data-change={block.index}
                              className={
                                !text ? "anchor" : i ? "insert" : "minus"
                              }
                            >
                              {text}
                            </span>
                          );
                        })}
                      </pre>
                    ) : (
                      <Pane
                        preview={previews[i]}
                        size={i ? row.after : row.before}
                        path={row.path}
                      />
                    )}
                  </div>
                  {(i ? row.after : row.before) !== null && (
                    <div
                      className="pane-actions"
                      role="group"
                      aria-label={"File from " + v.label}
                    >
                      <button
                        className="link"
                        aria-label={"Save a copy from " + v.label}
                        onClick={() => copy(v, row.path)}
                      >
                        <Copy />
                        Save a copy
                      </button>
                      <button
                        className="secondary"
                        aria-label={"Restore from " + v.label}
                        onClick={() => restore(v)}
                      >
                        <History />
                        {row.after === null ? "Recover file" : "Restore file"}
                      </button>
                    </div>
                  )}
                </section>
              ),
          )}
        </div>
      )}
    </Modal>
  );
}
