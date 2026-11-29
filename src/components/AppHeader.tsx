"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { BookOpen, LogOut } from "lucide-react";

import { Button } from "@/components/ui/button";

import { ThemeToggle } from "./ThemeToggle";

async function logout() {
  await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
  window.location.replace("/login");
}

export function AppHeader() {
  const [username, setUsername] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/auth/me", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { username: string } | null) => setUsername(d?.username ?? null))
      .catch(() => {});
  }, []);

  return (
    <header className="sticky top-0 z-30 border-b border-border bg-background/85 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-6xl items-center gap-3 px-4">
        <Link href="/" className="flex items-center gap-2 font-semibold tracking-tight">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <BookOpen className="size-4" />
          </span>
          <span className="hidden sm:inline">Library</span>
        </Link>
        <div className="flex-1" />
        <ThemeToggle />
        {username && (
          <div className="flex items-center gap-1 border-l border-border pl-2">
            <span
              className="flex h-8 w-8 items-center justify-center rounded-full bg-muted text-xs font-semibold uppercase text-muted-foreground"
              title={username}
            >
              {username.slice(0, 2)}
            </span>
            <Button
              variant="ghost"
              size="icon-lg"
              onClick={() => void logout()}
              aria-label="Sign out"
              title="Sign out"
            >
              <LogOut />
            </Button>
          </div>
        )}
      </div>
    </header>
  );
}
