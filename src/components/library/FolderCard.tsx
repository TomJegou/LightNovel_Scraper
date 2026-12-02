"use client";

import { FolderIcon, FolderInputIcon, PencilIcon, Trash2Icon } from "lucide-react";

import { ActionMenu } from "@/components/ActionMenu";
import { cn } from "@/lib/utils";

import { dragSource, useDropTarget, type DragItem } from "./drag";
import type { DialogState, Folder } from "./model";

const plural = (n: number, word: string) => (n > 0 ? `${n} ${word}${n > 1 ? "s" : ""}` : null);

export function FolderCard({
  folder,
  books,
  subfolders,
  onOpen,
  onDropItem,
  onAction,
}: {
  folder: Folder;
  books: number;
  subfolders: number;
  onOpen: (id: number) => void;
  onDropItem: (item: DragItem, folderId: number) => void;
  onAction: (d: DialogState) => void;
}) {
  const drop = useDropTarget((item) => onDropItem(item, folder.id));
  const counts = [plural(books, "book"), plural(subfolders, "folder")].filter(Boolean).join(" · ");
  return (
    <div
      className="group relative"
      {...dragSource({ type: "folder", id: folder.id })}
      {...drop.props}
    >
      <button
        type="button"
        onClick={() => onOpen(folder.id)}
        className={cn(
          "flex w-full items-center gap-3 rounded-xl border bg-card px-3 py-3 pr-11 text-left shadow-card transition-colors",
          drop.over ? "border-primary bg-accent" : "border-border hover:border-border-strong",
        )}
      >
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent text-primary">
          <FolderIcon size={18} />
        </span>
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium">{folder.name}</span>
          <span className="block text-xs text-subtle">{counts || "Empty"}</span>
        </span>
      </button>
      <ActionMenu
        label={`Actions for folder ${folder.name}`}
        className="absolute right-1.5 top-1/2 -translate-y-1/2 transition-opacity focus-within:opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100"
        items={[
          {
            label: "Rename",
            icon: <PencilIcon size={14} />,
            onSelect: () => onAction({ kind: "rename-folder", folder }),
          },
          {
            label: "Move to…",
            icon: <FolderInputIcon size={14} />,
            onSelect: () => onAction({ kind: "move-folder", folder }),
          },
          {
            label: "Delete",
            icon: <Trash2Icon size={14} />,
            danger: true,
            onSelect: () => onAction({ kind: "delete-folder", folder }),
          },
        ]}
      />
    </div>
  );
}

/** Breadcrumb entry, also a drop target (drop a book on "Library" to move it to the root). */
export function Crumb({
  label,
  onClick,
  onDropItem,
  current,
}: {
  label: string;
  onClick: () => void;
  onDropItem: (item: DragItem) => void;
  current?: boolean;
}) {
  const drop = useDropTarget(onDropItem);
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={current ? "page" : undefined}
      className={cn(
        "max-w-48 truncate rounded-md px-1.5 py-0.5 transition-colors",
        current ? "font-semibold text-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground",
        drop.over && "bg-accent text-primary",
      )}
      {...drop.props}
    >
      {label}
    </button>
  );
}
