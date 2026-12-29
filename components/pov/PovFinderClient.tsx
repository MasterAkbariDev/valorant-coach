"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import AppHeader, { applyTheme } from "@/components/AppHeader";
import { AgentPortrait, MapThumb } from "@/components/ValorantMedia";
import { useValorantContent } from "@/hooks/useValorantContent";
import { LAST_PLAYER_KEY, THEME_KEY, type ThemeId } from "@/lib/player-session";
import { msToClock } from "@/lib/pov/timestamps";
import type {
  KillEventView,
  KillPerspectiveMapping,
  MatchDetailView,
  MatchLibraryItem,
} from "@/lib/pov/types";
import { formatRiotId, parseRiotId, REGIONS } from "@/lib/riot-id";
import TwitchVodPlayer from "./TwitchVodPlayer";

type MatchVideoCard = {
  matchId: string;
  kill: KillEventView;
  perspective: KillPerspectiveMapping;
};

type MatchGroup = {
  match: MatchLibraryItem;
  detail: MatchDetailView;
  cards: MatchVideoCard[];
};

export default function PovFinderClient() {
  const content = useValorantContent();
  const [theme, setTheme] = useState<ThemeId>("crimson");
  const [riotIdInput, setRiotIdInput] = useState("");
  const [region, setRegion] = useState("eu");

  const [groups, setGroups] = useState<MatchGroup[]>([]);
  const [searching, setSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [statusText, setStatusText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [activeMatchId, setActiveMatchId] = useState<string | null>(null);
  const [selectedKillId, setSelectedKillId] = useState<number | null>(null);
  const [activePerspective, setActivePerspective] = useState<KillPerspectiveMapping | null>(null);
  const [leadInSeconds, setLeadInSeconds] = useState(5);
  const [seekNonce, setSeekNonce] = useState(0);

  // Auto-fill theme + Riot ID from localStorage, falling back to /api/config
  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      let filled = false;
      try {
        const savedTheme = localStorage.getItem(THEME_KEY) as ThemeId | null;
        if (savedTheme) {
          setTheme(savedTheme);
          applyTheme(savedTheme);
        }
        const savedPlayer = localStorage.getItem(LAST_PLAYER_KEY);
        if (savedPlayer) {
          const parsed = JSON.parse(savedPlayer) as { riotId?: string; region?: string };
          if (parsed.riotId) {
            setRiotIdInput(parsed.riotId);
            filled = true;
          }
          if (parsed.region) setRegion(parsed.region);
        }
      } catch {
        // ignore storage errors
      }
      if (!filled) {
        fetch("/api/config")
          .then((r) => r.json())
          .then((cfg: { riotName?: string; riotTag?: string; riotRegion?: string }) => {
            if (cancelled) return;
            if (cfg.riotName && cfg.riotTag) {
              setRiotIdInput(formatRiotId(cfg.riotName, cfg.riotTag));
            }
            if (cfg.riotRegion) setRegion(cfg.riotRegion);
          })
          .catch(() => {});
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const buildGroups = useCallback(async (list: MatchLibraryItem[]): Promise<MatchGroup[]> => {
    const withVideos = list.filter((m) => m.perspectivesCount > 0);
    if (!withVideos.length) return [];

    const results = await Promise.all(
      withVideos.map(async (match) => {
        const res = await fetch(`/api/pov/matches/${encodeURIComponent(match.matchId)}`, {
          cache: "no-store",
        });
        const json = (await res.json()) as { ok: boolean; detail?: MatchDetailView };
        if (!json.ok || !json.detail) return null;

        const cards: MatchVideoCard[] = [];
        for (const kill of json.detail.kills) {
          for (const perspective of kill.perspectives) {
            cards.push({ matchId: match.matchId, kill, perspective });
          }
        }
        // Fallback: if VODs are linked even before kill timestamps mapped, skip empty cards
        if (!cards.length && !json.detail.perspectives.length) return null;
        return { match, detail: json.detail, cards };
      }),
    );

    return results.filter((g): g is MatchGroup => g !== null);
  }, []);

  const handleSearch = useCallback(async () => {
    const parsed = parseRiotId(riotIdInput);
    if (!parsed.name || !parsed.tag) {
      setError("Enter a Riot ID as Name#Tag.");
      return;
    }

    setSearching(true);
    setHasSearched(true);
    setError(null);
    setStatusText("Syncing recent matches…");

    try {
      const params = new URLSearchParams({
        name: parsed.name,
        tag: parsed.tag,
        region,
        sync: "1",
      });
      const res = await fetch(`/api/pov/matches?${params.toString()}`, { cache: "no-store" });
      const json = (await res.json()) as {
        ok: boolean;
        matches?: MatchLibraryItem[];
        error?: string;
        defaultLeadInSeconds?: number;
      };

      if (!json.ok) {
        setError(json.error || "Failed to load matches.");
        setStatusText(null);
        return;
      }

      if (typeof json.defaultLeadInSeconds === "number") {
        setLeadInSeconds(json.defaultLeadInSeconds);
      }

      const list = json.matches ?? [];
      // Only search matches that have NOT been searched yet
      const unsearched = list.filter((m) => m.discoveryStatus === "pending");
      if (unsearched.length > 0) {
        for (let i = 0; i < unsearched.length; i += 1) {
          const m = unsearched[i];
          setStatusText(`Checking ${m.map} (${i + 1}/${unsearched.length})…`);
          await fetch(`/api/pov/matches/${encodeURIComponent(m.matchId)}/discover`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ leadInSeconds }),
          }).catch(() => {});
        }
      }

      // Reload library counts after searching new matches
      const freshParams = new URLSearchParams({
        name: parsed.name,
        tag: parsed.tag,
        region,
      });
      const freshRes = await fetch(`/api/pov/matches?${freshParams.toString()}`, {
        cache: "no-store",
      });
      const freshJson = (await freshRes.json()) as {
        ok: boolean;
        matches?: MatchLibraryItem[];
      };
      const finalList = freshJson.matches ?? list;
      const built = await buildGroups(finalList);
      setGroups(built);

      setStatusText(
        built.length > 0
          ? null
          : unsearched.length > 0
            ? `Checked ${unsearched.length} new match(es). No videos found.`
            : "All recent matches already checked. No videos found.",
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Search failed.");
      setStatusText(null);
    } finally {
      setSearching(false);
    }
  }, [riotIdInput, region, leadInSeconds, buildGroups]);

  const activeGroup = useMemo(
    () => groups.find((g) => g.match.matchId === activeMatchId) ?? null,
    [groups, activeMatchId],
  );

  const selectedKill = useMemo(
    () => activeGroup?.detail.kills.find((k) => k.id === selectedKillId) ?? null,
    [activeGroup, selectedKillId],
  );

  const playableKills = useMemo(
    () => activeGroup?.detail.kills.filter((k) => k.perspectives.length > 0) ?? [],
    [activeGroup],
  );
  const playableIndex = playableKills.findIndex((k) => k.id === selectedKillId);

  function openCard(card: MatchVideoCard) {
    setActiveMatchId(card.matchId);
    setSelectedKillId(card.kill.id ?? null);
    setActivePerspective(card.perspective);
    setSeekNonce((n) => n + 1);
  }

  return (
    <div className="app-shell">
      <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
        <AppHeader
          theme={theme}
          onTheme={(next) => {
            setTheme(next);
            applyTheme(next);
          }}
          active="pov"
        />

        {/* Minimalist Search Bar */}
        <section className="glass hero-card rounded-2xl p-5">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSearch();
            }}
            className="flex flex-wrap items-center gap-3"
          >
            <input
              type="text"
              value={riotIdInput}
              onChange={(e) => setRiotIdInput(e.target.value)}
              placeholder="Name#Tag"
              className="min-w-[200px] flex-1 rounded-xl border border-[var(--line)] bg-[var(--bg-2)] px-4 py-2.5 text-sm text-[var(--text)] placeholder:text-[var(--muted)]"
            />
            <select
              value={region}
              onChange={(e) => setRegion(e.target.value)}
              className="rounded-xl border border-[var(--line)] bg-[var(--bg-2)] px-3 py-2.5 text-sm uppercase text-[var(--text)]"
            >
              {REGIONS.map((r) => (
                <option key={r} value={r}>
                  {r.toUpperCase()}
                </option>
              ))}
            </select>
            <button
              type="submit"
              disabled={searching}
              className="btn-primary rounded-xl px-6 py-2.5 text-sm"
            >
              {searching ? "Searching…" : "Search"}
            </button>
          </form>

          {error && (
            <p className="mt-3 text-xs text-[var(--bad)]">{error}</p>
          )}
          {statusText && !error && (
            <p className="mt-3 text-xs text-[var(--muted)]">{statusText}</p>
          )}
        </section>

        {/* Active Video Player (appears when a card is clicked) */}
        {selectedKill && activePerspective && (
          <section className="space-y-2">
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => {
                  setActiveMatchId(null);
                  setSelectedKillId(null);
                  setActivePerspective(null);
                }}
                className="nav-pill text-xs"
              >
                Close player
              </button>
            </div>
            <TwitchVodPlayer
              selectedKill={selectedKill}
              activePerspective={activePerspective}
              leadInSeconds={leadInSeconds}
              onLeadInChange={(sec) => {
                setLeadInSeconds(sec);
                setSeekNonce((n) => n + 1);
              }}
              onSelectPerspective={(mapping) => {
                setActivePerspective(mapping);
                setSeekNonce((n) => n + 1);
              }}
              onPrevKill={() => {
                if (playableIndex > 0) {
                  const prev = playableKills[playableIndex - 1];
                  setSelectedKillId(prev.id ?? null);
                  setActivePerspective(prev.perspectives[0] ?? null);
                  setSeekNonce((n) => n + 1);
                }
              }}
              onNextKill={() => {
                if (playableIndex >= 0 && playableIndex < playableKills.length - 1) {
                  const next = playableKills[playableIndex + 1];
                  setSelectedKillId(next.id ?? null);
                  setActivePerspective(next.perspectives[0] ?? null);
                  setSeekNonce((n) => n + 1);
                }
              }}
              hasPrevKill={playableIndex > 0}
              hasNextKill={playableIndex >= 0 && playableIndex < playableKills.length - 1}
              seekNonce={seekNonce}
            />
          </section>
        )}

        {/* Map-Grouped Video Grid — ONLY shows matches that have videos */}
        {groups.length > 0 ? (
          <div className="space-y-8">
            {groups.map((group) => {
              const dateText = group.match.startedAt
                ? new Date(group.match.startedAt).toLocaleDateString(undefined, {
                    month: "short",
                    day: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                  })
                : "";
              const resultClass =
                group.match.result === "win"
                  ? "text-[var(--good)]"
                  : group.match.result === "loss"
                    ? "text-[var(--bad)]"
                    : "text-[var(--muted)]";

              return (
                <section key={group.match.matchId} className="space-y-3">
                  <div className="flex items-center gap-3">
                    <MapThumb
                      content={content}
                      name={group.match.map}
                      className="h-10 w-16 rounded-lg object-cover"
                    />
                    <div>
                      <div className="flex items-center gap-2">
                        <h2 className="display text-xl font-semibold">{group.match.map}</h2>
                        <span className={`text-xs font-semibold uppercase ${resultClass}`}>
                          {group.match.result}
                        </span>
                      </div>
                      <p className="text-xs text-[var(--muted)]">
                        {dateText} · {group.cards.length} clip{group.cards.length === 1 ? "" : "s"}
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    {group.cards.map((card) => {
                      const isActive =
                        activeMatchId === card.matchId &&
                        selectedKillId === card.kill.id &&
                        activePerspective?.matchVodLinkId === card.perspective.matchVodLinkId;
                      return (
                        <button
                          key={`${card.kill.eventKey}-${card.perspective.matchVodLinkId}`}
                          type="button"
                          onClick={() => openCard(card)}
                          className={`glass glass-hover flex flex-col gap-3 rounded-2xl p-4 text-left ${
                            isActive ? "border-[var(--accent)]" : ""
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-sm font-semibold">
                              {card.perspective.channelDisplayName}
                            </span>
                            <span
                              className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-medium uppercase ${
                                card.perspective.isOpponentPerspective
                                  ? "border-[var(--bad)]/40 bg-[var(--bad)]/12 text-[var(--bad)]"
                                  : "border-[var(--good)]/40 bg-[var(--good)]/12 text-[var(--good)]"
                              }`}
                            >
                              {card.perspective.isOpponentPerspective ? "Enemy" : "Team"}
                            </span>
                          </div>

                          <div className="flex items-center gap-2">
                            <AgentPortrait content={content} name={card.kill.killerAgent} size={32} />
                            <span className="text-xs text-[var(--muted)]">→</span>
                            <AgentPortrait content={content} name={card.kill.victimAgent} size={32} />
                            <div className="min-w-0">
                              <p className="truncate text-xs font-medium">
                                Round {card.kill.roundNumber} · {card.kill.victimAgent}
                              </p>
                              <p className="font-mono text-[11px] text-[var(--muted)]">
                                {msToClock(card.perspective.vodTimestampMs)}
                              </p>
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        ) : hasSearched && !searching && !error ? (
          <div className="glass rounded-2xl p-8 text-center text-sm text-[var(--muted)]">
            No videos found yet.
          </div>
        ) : null}
      </div>
    </div>
  );
}
