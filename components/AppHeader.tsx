"use client";

import Link from "next/link";
import { THEME_KEY, type ThemeId } from "@/lib/player-session";

const THEMES: { id: ThemeId; label: string }[] = [
  { id: "crimson", label: "Crimson" },
  { id: "ion", label: "Ion" },
  { id: "protocol", label: "Protocol" },
  { id: "radiant", label: "Radiant" },
];

export function applyTheme(theme: ThemeId) {
  document.documentElement.setAttribute("data-theme", theme);
  localStorage.setItem(THEME_KEY, theme);
}

const NAV_ITEMS: Array<{ id: "ranked" | "clip" | "studio"; href: string; label: string }> = [
  { id: "ranked", href: "/", label: "Ranked review" },
  { id: "clip", href: "/review", label: "Death clip" },
  { id: "studio", href: "/studio", label: "Studio" },
];

export default function AppHeader({
  theme,
  onTheme,
  active,
}: {
  theme: ThemeId;
  onTheme: (theme: ThemeId) => void;
  active: "ranked" | "clip" | "studio";
}) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--line)] pb-4">
      <Link href="/" className="flex items-center gap-3 group focus:outline-none">
        <span className="hero-glow grid h-9 w-9 place-items-center rounded-xl bg-[linear-gradient(135deg,var(--accent),var(--accent-2))] text-xs font-extrabold tracking-tight text-[#0b0d12] transition-transform duration-200 group-hover:scale-105">
          VC
        </span>
        <div>
          <h1 className="display text-lg font-semibold tracking-tight leading-tight sm:text-xl">
            VALORANT <span className="text-[var(--accent)]">COACH</span>
          </h1>
          <p className="text-[10px] font-medium uppercase tracking-[0.2em] text-[var(--muted)]">
            Ranked & Aim Adaptation
          </p>
        </div>
      </Link>

      <nav
        aria-label="Primary navigation"
        className="flex flex-wrap items-center gap-1 rounded-2xl border border-[var(--line)] bg-black/25 p-1 backdrop-blur-md"
      >
        {NAV_ITEMS.map((item) => {
          const isActive = active === item.id;
          return (
            <Link
              key={item.id}
              href={item.href}
              className={`relative rounded-xl px-3.5 py-1.5 text-sm font-medium transition-all duration-200 ${
                isActive
                  ? "bg-[color-mix(in_srgb,var(--accent)_16%,rgba(255,255,255,0.06))] text-[var(--text)] shadow-[inset_0_-2px_0_var(--accent)]"
                  : "text-[var(--muted)] hover:bg-white/5 hover:text-[var(--text)]"
              }`}
            >
              {item.label}
            </Link>
          );
        })}
      </nav>

      <div className="flex items-center gap-2 rounded-full border border-[var(--line)] bg-black/20 px-2.5 py-1.5">
        {THEMES.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => onTheme(item.id)}
            className={`theme-dot cursor-pointer transition-transform hover:scale-110 ${
              theme === item.id ? "theme-dot-active" : ""
            }`}
            data-theme-preview={item.id}
            aria-label={`Switch theme to ${item.label}`}
            title={item.label}
          />
        ))}
      </div>
    </header>
  );
}
