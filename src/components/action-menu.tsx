"use client";

import { MoreVerticalIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export type MenuItem = {
  label: string;
  icon?: ReactNode;
  danger?: boolean;
  onSelect: () => void;
};

/**
 * "⋮" button over a card (book cover, folder) opening its actions.
 * shadcn DropdownMenu: keyboard navigation, collision-aware placement.
 * Destructive items are grouped last, after a separator.
 */
export function ActionMenu({
  label,
  items,
  className,
}: {
  label: string;
  items: MenuItem[];
  /** Positions the trigger, e.g. "absolute right-1.5 top-1.5". */
  className?: string;
}) {
  const safe = items.filter((i) => !i.danger);
  const danger = items.filter((i) => i.danger);
  const item = (i: MenuItem) => (
    <DropdownMenuItem
      key={i.label}
      variant={i.danger ? "destructive" : "default"}
      // Radix closes the menu, then the action may open a dialog.
      onSelect={() => i.onSelect()}
    >
      {i.icon}
      {i.label}
    </DropdownMenuItem>
  );
  return (
    <div className={className}>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            aria-label={label}
            title={label}
            // Over covers: stays readable on any image.
            className="bg-overlay text-white backdrop-blur hover:bg-black/70 hover:text-white aria-expanded:bg-black/70 aria-expanded:text-white dark:hover:bg-black/70"
          >
            <MoreVerticalIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-44">
          {safe.map(item)}
          {safe.length > 0 && danger.length > 0 && <DropdownMenuSeparator />}
          {danger.map(item)}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
