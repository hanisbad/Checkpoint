import { invoke } from "@tauri-apps/api/core";

export type Folder = {
  id: number;
  path: string;
  automatic: boolean;
  active: string;
};
export type Version = {
  id: number;
  label: string;
  stamp: number;
  kind: "manual" | "restore" | "safety" | "auto" | "branch";
  files: number;
  bytes: number;
  branch: string;
};
export type Change = {
  path: string;
  before: number | null;
  after: number | null;
  status: "added" | "edited" | "removed" | "same";
};
export type Preview = {
  format: "text" | "image" | "document" | "binary";
  data: string;
};
export type SavedFile = {
  path: string;
  revisions: [number, number][];
  missing: boolean;
};
export type Impact = {
  fingerprint: number[];
  changes: Change[];
  folders: number;
};
export type View = {
  current: number;
  folders: Folder[];
  versions: Version[];
  storage: number;
  explorer: boolean;
  modern: boolean;
  warning: string | null;
  limit: number;
};
export type Action =
  | { op: "start"; path: string; title: string; automatic: boolean }
  | { op: "view" | "reveal" }
  | { op: "save"; title: string }
  | { op: "explorer" | "automatic"; on: boolean }
  | { op: "delete"; id: number }
  | { op: "rename"; id: number; title: string }
  | { op: "forget"; branch?: string }
  | { op: "fork"; id: number; name: string }
  | {
      op: "restore";
      id: number;
      file?: string;
      switch?: string;
      expected?: number[];
    };
type Read =
  | { op: "compare"; id: number; base?: number }
  | { op: "preview"; id: number; path: string }
  | { op: "export"; id: number; parent: string }
  | { op: "impact"; id: number }
  | { op: "verify" }
  | { op: "findFiles"; branch: string }
  | { op: "copyFile"; id: number; path: string; parent: string };
export function run<T = View>(folder: number, action: Action | Read) {
  return invoke<T>("operate", { folder, action });
}
export const choose = () => invoke<string | null>("pick_folder");
export type Launch = {
  path: string;
  action: "open" | "save" | "restore" | "delete";
  version: number | null;
};
export const launch = () => invoke<Launch | null>("launch_folder");
export const nameOf = (s: string) =>
  s.split(/[\\/]/).filter(Boolean).at(-1) ?? s;
export function bytes(n: number) {
  let unit = 0;
  while (n >= 1024 && unit < 5) {
    n /= 1024;
    unit++;
  }
  return (
    new Intl.NumberFormat("en", {
      maximumFractionDigits: unit && n < 100 ? 1 : 0,
    }).format(n) +
    " " +
    ["B", "KB", "MB", "GB", "TB", "PB"][unit]
  );
}
export const countFiles = (n: number) =>
  n.toLocaleString() + " file" + (n === 1 ? "" : "s");
export const time = (stamp: number) =>
  new Date(stamp).toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
  });
export const timestamp = (stamp: number) =>
  new Date(stamp).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }) +
  " at " +
  time(stamp);
export function day(stamp: number) {
  const d = new Date(stamp);
  const today = new Date();
  if (today.toDateString() === d.toDateString()) return "Today";
  today.setDate(today.getDate() - 1);
  if (today.toDateString() === d.toDateString()) return "Yesterday";
  return d.toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: today.getFullYear() === d.getFullYear() ? undefined : "numeric",
  });
}
export const status = {
  added: "New files",
  removed: "Deleted",
  edited: "Changed",
  same: "Unchanged",
};
export function branchList(view: View) {
  return [...new Set(view.versions.map((v) => v.branch))].sort((a, b) =>
    a.localeCompare(b),
  );
}
