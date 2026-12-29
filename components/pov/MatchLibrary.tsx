"use client";

import { MapThumb } from "@/components/ValorantMedia";
import type { ValorantContent } from "@/lib/valorant/content";
import type { MatchLibraryItem } from "@/lib/pov/types";

function statusLabel(status: MatchLibraryItem["discoveryStatus"]) {
  switch (status) {
    case "completed":
      return { text: "VODs found", cls: "text-[var(--good)] border-[var(--good)]/40 bg-[var(--good)]/10" };
    case "partial":
      return { text: "Partial", cls: "text-[var(--warn)] border-[var(--warn)]/40 bg-[var(--warn)]/10" };
    case "running":
      return { text: "Searching…", cls: "text-[var(--accent-2)] border-[var(--accent)]/40 bg-[var(--accent)]/10" };
    case "no_vods":
      return { text: "No VODs", cls: "text-[var(--muted)] border-[var(--line)] bg-white/5" };
    case "error":
      return { text: "Error", cls: "text-[var(--bad)] border-[var(--bad)]/40 bg-[var(--bad)]/10" };
    default:
      return { text: "Pending", cls: "text-[var(--muted)] border-[var(--line)] bg-white/5" };
  }
}

export default function MatchLibrary({
  matches,
  selectedMatchId,
  onSelect,
  content,
}: {
  matches: MatchLibraryItem[];
  selectedMatchId: string | null;
  onSelect: (matchId: string) => void;
  content: ValorantContent | null;
}) {
  if (!matches.length) {
    return (
      <div className="glass rounded-2xl p-5 text-sm text-[var(--muted)]">
        No matches synced yet. Enter a Riot ID above and click{" "}
        <span className="text-[var(--text)]">Sync matches</span> to load recent games.
      </div>
    );
  }

  return (
    <div className="glass overflow-hidden rounded-2xl">
      <div className="border-b border-[var(--line)] px-4 py-3">
        <h2 className="display text-base font-semibold">Match Library</h2>
        <p className="text-xs text-[var(--muted)]">{matches.length} recent match(es)</p>
      </div>
      <ul className="max-h-[38rem] divide-y divide-[var(--line)] overflow-y-auto">
        {matches.map((match) => {
          const active = match.matchId === selectedMatchId;
          const badge = statusLabel(match.discoveryStatus);
          const dateText = match.startedAt
            ? new Date(match.startedAt).toLocaleDateString(undefined, {
                month: "short",
                day: "numeric",
                hour: "2-digit",
                minute: "2-digit",
              })
            : "Unknown date";
          const resultColor =
            match.result === "win"
              ? "text-[var(--good)]"
              : match.result === "loss"
                ? "text-[var(--bad)]"
                : "text-[var(--muted)]";

          return (
            <li key={match.matchId}>
              <button
                type="button"
                onClick={() => onSelect(match.matchId)}
                className={`flex w-full items-center gap-3 px-4 py-3 text-left transition ${
                  active
                    ? "bg-[var(--accent)]/12"
                    : "hover:bg-white/[0.04]"
                }`}
              >
                <MapThumb
                  content={content}
                  name={match.map}
                  className="h-11 w-16 shrink-0 rounded-lg object-cover"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-semibold">{match.map}</span>
                    <span className={`text-xs font-semibold uppercase ${resultColor}`}>
                      {match.result}
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-[11px] text-[var(--muted)]">
                    {dateText} · {match.myAgent}
                  </p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px]">
                    <span className="text-[var(--text)]">
                      {match.qualifyingKillsCount} kills
                    </span>
                    <span className="text-[var(--muted)]">·</span>
                    <span className="text-[var(--muted)]">
                      {match.perspectivesCount} POV{match.perspectivesCount === 1 ? "" : "s"}
                    </span>
                    <span className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${badge.cls}`}>
                      {badge.text}
                    </span>
                  </div>
                </div>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
