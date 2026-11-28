"use client";

import { useSyncExternalStore } from "react";

import { MonitorIcon, MoonIcon, SunIcon } from "./icons";
import { THEME_STORAGE_KEY, type ThemePref } from "./theme";
import { button } from "./ui";

const ORDER: ThemePref[] = ["system", "light", "dark"];
const LABEL: Record<ThemePref, string> = {
  system: "Theme: system",
  light: "Theme: light",
  dark: "Theme: dark",
};

const listeners = new Set<() => void>();

function read(): ThemePref {
  const t = document.documentElement.dataset.theme;
  return t === "light" || t === "dark" ? t : "system";
}

function apply(pref: ThemePref) {
  const root = document.documentElement;
  if (pref === "system") delete root.dataset.theme;
  else root.dataset.theme = pref;
  try {
    if (pref === "system") localStorage.removeItem(THEME_STORAGE_KEY);
    else localStorage.setItem(THEME_STORAGE_KEY, pref);
  } catch {
    // Storage unavailable: theme still applies for this page view.
  }
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function ThemeToggle() {
  const pref = useSyncExternalStore(subscribe, read, () => "system" as ThemePref);
  const next = ORDER[(ORDER.indexOf(pref) + 1) % ORDER.length];
  const Icon = pref === "light" ? SunIcon : pref === "dark" ? MoonIcon : MonitorIcon;
  return (
    <button
      type="button"
      onClick={() => apply(next)}
      className={button("ghost", "icon")}
      aria-label={`${LABEL[pref]} (switch to ${next})`}
      title={LABEL[pref]}
    >
      <Icon />
    </button>
  );
}
