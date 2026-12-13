"use client";

import { useState } from "react";

import { FolderIcon, SparklesIcon } from "lucide-react";

import { FormDialog } from "@/components/FormDialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { apiFetch, errorText } from "@/lib/api-client";
import { flattenTree, subtreeIds } from "@/lib/folder-tree";
import { suggestTitle } from "@/lib/suggest-title";
import { cn } from "@/lib/utils";

import { titleOf, type DialogState, type Folder, type LibraryEntry } from "./model";

/** Radio list of destinations: the root, then every folder, indented. */
function FolderPicker({
  folders,
  value,
  onChange,
  exclude,
}: {
  folders: Folder[];
  value: number | null;
  onChange: (id: number | null) => void;
  exclude?: Set<number>;
}) {
  // RadioGroup values are strings: "root" or the folder id.
  const option = (id: number | null, label: string, depth: number, disabled: boolean) => {
    const v = id === null ? "root" : String(id);
    return (
      <Label
        key={v}
        htmlFor={`dest-${v}`}
        className={cn(
          "cursor-pointer rounded-lg px-2 py-1.5 font-normal",
          value === id ? "bg-accent text-accent-foreground" : "hover:bg-muted",
          disabled && "pointer-events-none opacity-40",
        )}
        style={{ paddingLeft: `${0.5 + depth * 1.1}rem` }}
      >
        <RadioGroupItem id={`dest-${v}`} value={v} disabled={disabled} />
        <FolderIcon size={14} className="shrink-0 text-subtle" />
        <span className="truncate">{label}</span>
      </Label>
    );
  };
  return (
    <RadioGroup
      value={value === null ? "root" : String(value)}
      onValueChange={(v) => onChange(v === "root" ? null : Number(v))}
      aria-label="Destination folder"
      className="max-h-72 gap-0.5 overflow-y-auto rounded-xl border border-border p-1"
    >
      {option(null, "Library (root)", 0, false)}
      {flattenTree(folders).map(({ folder, depth }) =>
        option(folder.id, folder.name, depth + 1, exclude?.has(folder.id) ?? false),
      )}
    </RadioGroup>
  );
}

/** Rename / move / hide / folder dialogs of the library page. */
export function ActionDialog({
  state,
  folders,
  library,
  currentFolder,
  onDone,
  onClose,
}: {
  state: DialogState;
  folders: Folder[];
  /** The whole library, for the title suggestion of the Rename dialog. */
  library: LibraryEntry[];
  currentFolder: number | null;
  onDone: () => void;
  onClose: () => void;
}) {
  const initialText =
    state.kind === "rename-book"
      ? titleOf(state.entry)
      : state.kind === "rename-folder"
        ? state.folder.name
        : "";
  const initialTarget =
    state.kind === "move-book"
      ? state.entry.folderId
      : state.kind === "move-folder"
        ? state.folder.parentId
        : null;
  const [text, setText] = useState(initialText);
  const [target, setTarget] = useState<number | null>(initialTarget);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (method: string, path: string, body?: unknown) => {
    setBusy(true);
    setError(null);
    try {
      await apiFetch(path, { method, body });
      onDone();
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };

  const common = { busy, error, onClose };

  switch (state.kind) {
    case "rename-book": {
      const { entry } = state;
      const original = entry.originalTitle ?? entry.bookId;
      // The volume put into the format the other books of its folder use.
      const suggestion = suggestTitle(
        { title: titleOf(entry), originalTitle: entry.originalTitle },
        library
          .filter((b) => b.id !== entry.id && !b.hidden && b.folderId === entry.folderId)
          .map(titleOf),
      );
      return (
        <FormDialog
          {...common}
          title="Rename book"
          submitLabel="Save"
          onSubmit={() =>
            run("PATCH", `/api/library/${entry.id}`, {
              // Same as the original (or blank) = no custom title.
              title: text.trim() === original ? null : text,
            })
          }
        >
          <Input
            autoFocus
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={200}
            aria-label="Title"
          />
          <p className="flex flex-wrap items-center gap-x-2 text-xs text-subtle">
            <span className="truncate">Original: {original}</span>
            {text !== original && (
              <Button
                type="button"
                variant="link"
                size="xs"
                className="h-auto px-0"
                onClick={() => setText(original)}
              >
                Restore
              </Button>
            )}
          </p>
          {suggestion && text.trim() !== suggestion && (
            <div className="flex items-center gap-2 rounded-lg bg-accent px-3 py-2 text-xs">
              <SparklesIcon className="size-3.5 shrink-0 text-primary" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="text-muted-foreground">Suggested, like the rest of the folder: </span>
                <span className="font-medium text-accent-foreground">{suggestion}</span>
              </span>
              <Button type="button" variant="outline" size="xs" onClick={() => setText(suggestion)}>
                Use
              </Button>
            </div>
          )}
        </FormDialog>
      );
    }
    case "hide-book":
      return (
        <FormDialog
          {...common}
          title="Hide this book?"
          description={`“${titleOf(state.entry)}” will disappear from your library only: the library is shared, other users keep it. Your reading position is kept; use “Show hidden” to bring it back.`}
          submitLabel="Hide"
          onSubmit={() => run("DELETE", `/api/library/${state.entry.id}`)}
        />
      );
    case "move-book":
      return (
        <FormDialog
          {...common}
          title={`Move “${titleOf(state.entry)}”`}
          submitLabel="Move"
          onSubmit={() => run("PATCH", `/api/library/${state.entry.id}`, { folderId: target })}
        >
          <FolderPicker folders={folders} value={target} onChange={setTarget} />
        </FormDialog>
      );
    case "new-folder":
      return (
        <FormDialog
          {...common}
          title="New folder"
          submitLabel="Create"
          onSubmit={() => run("POST", "/api/folders", { name: text, parentId: currentFolder })}
        >
          <Input
            autoFocus
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={100}
            placeholder="Folder name"
            aria-label="Folder name"
          />
        </FormDialog>
      );
    case "rename-folder":
      return (
        <FormDialog
          {...common}
          title="Rename folder"
          submitLabel="Save"
          onSubmit={() => run("PATCH", `/api/folders/${state.folder.id}`, { name: text })}
        >
          <Input
            autoFocus
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={100}
            aria-label="Folder name"
          />
        </FormDialog>
      );
    case "move-folder":
      return (
        <FormDialog
          {...common}
          title={`Move folder “${state.folder.name}”`}
          submitLabel="Move"
          onSubmit={() => run("PATCH", `/api/folders/${state.folder.id}`, { parentId: target })}
        >
          <FolderPicker
            folders={folders}
            value={target}
            onChange={setTarget}
            exclude={subtreeIds(state.folder.id, folders)}
          />
        </FormDialog>
      );
    case "delete-folder":
      return (
        <FormDialog
          {...common}
          title="Delete folder?"
          description={`“${state.folder.name}” will be deleted. Its books and subfolders are kept: they move up one level.`}
          submitLabel="Delete"
          danger
          onSubmit={() => run("DELETE", `/api/folders/${state.folder.id}`)}
        />
      );
  }
}
