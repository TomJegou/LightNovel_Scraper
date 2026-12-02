import type { Folder } from "@/lib/folders";

/** Natural, case-insensitive order: "Vol. 2" before "Vol. 10". */
export const byTitle = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** Folders from the root down to `id` (inclusive). */
export function pathTo(id: number | null, byId: Map<number, Folder>): Folder[] {
  const out: Folder[] = [];
  const seen = new Set<number>();
  let cur = id === null ? undefined : byId.get(id);
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    out.unshift(cur);
    cur = cur.parentId === null ? undefined : byId.get(cur.parentId);
  }
  return out;
}

/** `id` and every folder below it. */
export function subtreeIds(id: number, folders: Folder[]): Set<number> {
  const out = new Set([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const f of folders) {
      if (f.parentId !== null && out.has(f.parentId) && !out.has(f.id)) {
        out.add(f.id);
        grew = true;
      }
    }
  }
  return out;
}

/** Folders as an indented list (depth-first, natural name order). */
export function flattenTree(folders: Folder[]): { folder: Folder; depth: number }[] {
  const children = new Map<number | null, Folder[]>();
  for (const f of folders) {
    const list = children.get(f.parentId) ?? [];
    list.push(f);
    children.set(f.parentId, list);
  }
  const out: { folder: Folder; depth: number }[] = [];
  const walk = (parent: number | null, depth: number) => {
    const list = (children.get(parent) ?? []).sort((a, b) => byTitle.compare(a.name, b.name));
    for (const f of list) {
      out.push({ folder: f, depth });
      walk(f.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}
