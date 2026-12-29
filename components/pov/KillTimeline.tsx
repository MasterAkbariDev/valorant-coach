"use client";

import { AgentPortrait } from "@/components/ValorantMedia";
import type { ValorantContent } from "@/lib/valorant/content";
import { msToClock, msToRoundClock } from "@/lib/pov/timestamps";
import type { KillEventView, KillPerspectiveMapping } from "@/lib/pov/types";

function confidenceTextClass(level: KillPerspectiveMapping["confidenceLevel"]) {
  if (level === "verified") return "text-[var(--good)]";
  if (level === "estimated") return "text-[var(--warn)]";
  return "text-[var(--bad)]";
}

export default function KillTimeline({
  kills,
  selectedKillId,
  onSelectKill,
  content,
}: {
  kills: KillEventView[];
  selectedKillId: number | null;
  onSelectKill: (kill: KillEventView) => void;
  content: ValorantContent | null;
}) {
  return (
    <div className="glass overflow-hidden rounded-2xl">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] px-4 py-3">
        <div>
          <h2 className="display text-base font-semibold">Qualifying Kill Timeline</h2>
          <p className="text-xs text-[var(--muted)]">
            Confirmed kills by you against opposing players only. Click any event to jump 5s before the kill.
          </p>
        </div>
        <span className="rounded-full border border-[var(--line)] px-2.5 py-0.5 text-xs text-[var(--muted)]">
          {kills.length} confirmed
        </span>
      </div>

      {!kills.length ? (
        <div className="p-5 text-sm text-[var(--muted)]">
          No confirmed qualifying kills found for this match.
        </div>
      ) : (
        <ul className="divide-y divide-[var(--line)]">
          {kills.map((kill) => {
            const active = kill.id === selectedKillId;
            const primary = kill.perspectives[0] ?? null;
            return (
              <li key={kill.eventKey}>
                <button
                  type="button"
                  onClick={() => onSelectKill(kill)}
                  className={`flex w-full flex-wrap items-center justify-between gap-3 px-4 py-3 text-left transition ${
                    active ? "bg-[var(--accent)]/12" : "hover:bg-white/[0.04]"
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="w-10 shrink-0 rounded-md bg-white/[0.06] py-1 text-center font-mono text-xs font-semibold">
                      R{kill.roundNumber}
                    </span>
                    <AgentPortrait content={content} name={kill.killerAgent} size={30} />
                    <span className="text-xs text-[var(--muted)]">→</span>
                    <AgentPortrait content={content} name={kill.victimAgent} size={30} />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">
                        {kill.victimRiotId}{" "}
                        <span className="text-xs text-[var(--muted)]">({kill.victimAgent})</span>
                      </p>
                      <p className="text-[11px] text-[var(--muted)]">
                        {kill.weaponName}
                        {kill.isUltimateOrAbility ? " · Ability/Ult" : ""}
                        {" · "}
                        Round {msToRoundClock(kill.timeInRoundMs)}
                      </p>
                    </div>
                  </div>

                  <div className="text-right">
                    {primary ? (
                      <>
                        <p className="font-mono text-xs font-semibold text-[var(--text)]">
                          {msToClock(primary.vodTimestampMs)}
                        </p>
                        <p className="text-[11px] text-[var(--muted)]">
                          {primary.channelDisplayName}
                          {kill.perspectives.length > 1
                            ? ` +${kill.perspectives.length - 1}`
                            : ""}
                          {" · "}
                          <span className={`capitalize ${confidenceTextClass(primary.confidenceLevel)}`}>
                            {primary.confidenceLevel}
                          </span>
                        </p>
                      </>
                    ) : (
                      <p className="text-[11px] text-[var(--muted)]">No VOD linked yet</p>
                    )}
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
