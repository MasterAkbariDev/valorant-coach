"use client";

import { useState } from "react";
import { msToClock } from "@/lib/pov/timestamps";
import type { MatchDetailView, MatchPerspectiveView } from "@/lib/pov/types";

function syncBadge(status: MatchPerspectiveView["link"]["syncStatus"]) {
  if (status === "verified") {
    return "border-[var(--good)]/40 bg-[var(--good)]/15 text-[var(--good)]";
  }
  if (status === "estimated") {
    return "border-[var(--warn)]/40 bg-[var(--warn)]/15 text-[var(--warn)]";
  }
  return "border-[var(--bad)]/40 bg-[var(--bad)]/15 text-[var(--bad)]";
}

export default function MatchDetailsPanel({
  detail,
  onDiscover,
  discovering,
  onAddAnchor,
  onAddManualVod,
  onSelectPerspective,
}: {
  detail: MatchDetailView;
  onDiscover: () => void;
  discovering: boolean;
  onAddAnchor: (linkId: number, matchElapsedMs: number, vodTimestamp: string) => Promise<void>;
  onAddManualVod: (payload: {
    participantPuuid: string;
    vodUrl: string;
    channelName?: string;
    vodMatchStartTimestamp?: string;
  }) => Promise<void>;
  onSelectPerspective: (perspective: MatchPerspectiveView) => void;
}) {
  const [showAddForm, setShowAddForm] = useState(false);
  const [openCalibrateId, setOpenCalibrateId] = useState<number | null>(null);
  const [anchorInputs, setAnchorInputs] = useState<Record<number, string>>({});
  const [anchorKillIdx, setAnchorKillIdx] = useState<Record<number, number>>({});
  const [savingLinkId, setSavingLinkId] = useState<number | null>(null);

  const [manualVodUrl, setManualVodUrl] = useState("");
  const [manualParticipant, setManualParticipant] = useState("");
  const [manualMatchStart, setManualMatchStart] = useState("");
  const [addingVod, setAddingVod] = useState(false);

  // Only show opposing players that the user killed (or opponents if none recorded yet)
  const killedPuuids = new Set(detail.kills.map((k) => k.victimPuuid));
  const killedEnemies = detail.participants.filter(
    (p) => p.isOpponent && killedPuuids.has(p.puuid),
  );
  const selectableEnemies =
    killedEnemies.length > 0
      ? killedEnemies
      : detail.participants.filter((p) => p.isOpponent);

  // Show VODs from BOTH opposing players (prioritized) and teammates — clearly badged
  const sortedPerspectives = [...detail.perspectives].sort((a, b) => {
    if (a.link.isOpponent !== b.link.isOpponent) {
      return a.link.isOpponent ? -1 : 1;
    }
    return b.link.syncConfidence - a.link.syncConfidence;
  });
  const enemyCount = sortedPerspectives.filter((p) => p.link.isOpponent).length;
  const teammateCount = sortedPerspectives.length - enemyCount;

  async function handleSaveAnchor(perspective: MatchPerspectiveView) {
    const linkId = perspective.link.id;
    if (!linkId) return;
    const rawTs = (anchorInputs[linkId] ?? "").trim();
    if (!rawTs) return;

    const selectedIdx = anchorKillIdx[linkId] ?? -1;
    let matchElapsedMs = 0;
    if (selectedIdx >= 0 && detail.kills[selectedIdx]) {
      const kill = detail.kills[selectedIdx];
      matchElapsedMs =
        kill.timeInMatchMs !== null
          ? kill.timeInMatchMs
          : Math.max(0, (kill.roundNumber - 1) * 100_000 + kill.timeInRoundMs);
    }

    setSavingLinkId(linkId);
    try {
      await onAddAnchor(linkId, matchElapsedMs, rawTs);
      setAnchorInputs((prev) => ({ ...prev, [linkId]: "" }));
      setOpenCalibrateId(null);
    } finally {
      setSavingLinkId(null);
    }
  }

  async function handleAddManualVodSubmit(e: React.FormEvent) {
    e.preventDefault();
    const targetPuuid = manualParticipant || selectableEnemies[0]?.puuid;
    if (!targetPuuid || !manualVodUrl.trim()) return;
    setAddingVod(true);
    try {
      await onAddManualVod({
        participantPuuid: targetPuuid,
        vodUrl: manualVodUrl.trim(),
        vodMatchStartTimestamp: manualMatchStart.trim() || undefined,
      });
      setManualVodUrl("");
      setManualMatchStart("");
      setShowAddForm(false);
    } finally {
      setAddingVod(false);
    }
  }

  return (
    <div className="glass rounded-2xl p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="display text-base font-semibold">Streamer VODs (Enemies & Teammates)</h2>
          <p className="text-xs text-[var(--muted)]">
            {sortedPerspectives.length > 0
              ? `${sortedPerspectives.length} perspective${sortedPerspectives.length === 1 ? "" : "s"} found (${enemyCount} enemy, ${teammateCount} teammate).`
              : "No streamer VODs found for this match yet."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {detail.twitchConfigured && (
            <button
              type="button"
              onClick={onDiscover}
              disabled={discovering}
              className="btn-primary rounded-xl px-4 py-2 text-xs"
            >
              {discovering ? "Searching…" : "Find VODs"}
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowAddForm((prev) => !prev)}
            className="nav-pill text-xs"
          >
            {showAddForm ? "Close" : "+ Add VOD"}
          </button>
        </div>
      </div>

      {showAddForm && (
        <form
          onSubmit={handleAddManualVodSubmit}
          className="mt-4 grid gap-2 rounded-xl border border-[var(--line)] bg-black/20 p-3 sm:grid-cols-2 lg:grid-cols-5"
        >
          <select
            value={manualParticipant || selectableEnemies[0]?.puuid || ""}
            onChange={(e) => setManualParticipant(e.target.value)}
            className="rounded-xl border border-[var(--line)] bg-[var(--bg-2)] px-3 py-2 text-xs text-[var(--text)]"
          >
            {selectableEnemies.map((p) => (
              <option key={p.puuid} value={p.puuid}>
                {p.riotName}#{p.riotTag} ({p.agent})
              </option>
            ))}
          </select>
          <input
            type="text"
            placeholder="Twitch VOD or YouTube URL"
            value={manualVodUrl}
            onChange={(e) => setManualVodUrl(e.target.value)}
            className="rounded-xl border border-[var(--line)] bg-[var(--bg-2)] px-3 py-2 text-xs text-[var(--text)] placeholder:text-[var(--muted)] sm:col-span-2"
          />
          <input
            type="text"
            placeholder="Start time (optional, 01:10:00)"
            value={manualMatchStart}
            onChange={(e) => setManualMatchStart(e.target.value)}
            className="rounded-xl border border-[var(--line)] bg-[var(--bg-2)] px-3 py-2 text-xs text-[var(--text)] placeholder:text-[var(--muted)]"
          />
          <button
            type="submit"
            disabled={addingVod || !manualVodUrl.trim()}
            className="btn-primary rounded-xl px-4 py-2 text-xs disabled:opacity-50"
          >
            {addingVod ? "Adding…" : "Save VOD"}
          </button>
        </form>
      )}

      {sortedPerspectives.length > 0 && (
        <div className="mt-4 space-y-3">
          {sortedPerspectives.map((p) => {
            const linkId = p.link.id ?? 0;
            const calibrating = openCalibrateId === linkId;
            return (
              <div
                key={p.vod.vodId}
                className="rounded-xl border border-[var(--line)] bg-black/20 p-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold">{p.channel.displayName}</span>
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[10px] font-medium uppercase ${
                          p.link.isOpponent
                            ? "border-[var(--bad)]/40 bg-[var(--bad)]/12 text-[var(--bad)]"
                            : "border-[var(--good)]/40 bg-[var(--good)]/12 text-[var(--good)]"
                        }`}
                      >
                        {p.link.isOpponent ? "Enemy" : "Teammate"}
                      </span>
                      {p.participant && (
                        <span className="text-xs text-[var(--muted)]">
                          ({p.participant.agent})
                        </span>
                      )}
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[10px] font-medium capitalize ${syncBadge(
                          p.link.syncStatus,
                        )}`}
                      >
                        {p.link.syncStatus}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate text-xs text-[var(--muted)]">
                      {p.vod.title}
                      {p.vod.durationSeconds > 0
                        ? ` · ${msToClock(p.vod.durationSeconds * 1000)}`
                        : ""}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    {linkId > 0 && (
                      <button
                        type="button"
                        onClick={() => setOpenCalibrateId(calibrating ? null : linkId)}
                        className="text-xs text-[var(--muted)] hover:text-[var(--text)]"
                      >
                        {calibrating ? "Cancel" : "Adjust timing"}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onSelectPerspective(p)}
                      className="btn-primary rounded-lg px-3 py-1.5 text-xs"
                    >
                      Watch
                    </button>
                  </div>
                </div>

                {calibrating && linkId > 0 && (
                  <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-[var(--line)] pt-2.5">
                    <select
                      value={anchorKillIdx[linkId] ?? -1}
                      onChange={(e) =>
                        setAnchorKillIdx((prev) => ({
                          ...prev,
                          [linkId]: Number(e.target.value),
                        }))
                      }
                      className="rounded-lg border border-[var(--line)] bg-[var(--bg-2)] px-2 py-1 text-xs text-[var(--text)]"
                    >
                      <option value={-1}>Match start (0:00)</option>
                      {detail.kills.map((kill, idx) => (
                        <option key={kill.eventKey} value={idx}>
                          R{kill.roundNumber} kill vs {kill.victimAgent}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      placeholder="VOD time e.g. 01:24:35"
                      value={anchorInputs[linkId] ?? ""}
                      onChange={(e) =>
                        setAnchorInputs((prev) => ({ ...prev, [linkId]: e.target.value }))
                      }
                      className="w-44 rounded-lg border border-[var(--line)] bg-[var(--bg-2)] px-2.5 py-1 text-xs text-[var(--text)] placeholder:text-[var(--muted)]"
                    />
                    <button
                      type="button"
                      onClick={() => handleSaveAnchor(p)}
                      disabled={savingLinkId === linkId}
                      className="nav-pill text-xs"
                    >
                      {savingLinkId === linkId ? "Saving…" : "Apply"}
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
