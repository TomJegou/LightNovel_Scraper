"use client";

import { useState } from "react";

/** Drag payload between cards and drop targets. */
const DRAG_TYPE = "application/x-lightnovel";
export type DragItem = { type: "book" | "folder"; id: number };

/** Props that make an element draggable as `item`. */
export function dragSource(item: DragItem) {
  return {
    draggable: true,
    onDragStart: (e: React.DragEvent) => {
      e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(item));
      e.dataTransfer.effectAllowed = "move";
    },
  };
}

function readDrag(e: React.DragEvent): DragItem | null {
  try {
    const raw = e.dataTransfer.getData(DRAG_TYPE);
    return raw ? (JSON.parse(raw) as DragItem) : null;
  } catch {
    return null;
  }
}

/** Drop target; `over` is true while something is dragged over it. */
export function useDropTarget(onDrop: (item: DragItem) => void) {
  const [over, setOver] = useState(false);
  return {
    over,
    props: {
      onDragOver: (e: React.DragEvent) => {
        if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        setOver(true);
      },
      onDragLeave: () => setOver(false),
      onDrop: (e: React.DragEvent) => {
        setOver(false);
        const item = readDrag(e);
        if (!item) return;
        e.preventDefault();
        onDrop(item);
      },
    },
  };
}
