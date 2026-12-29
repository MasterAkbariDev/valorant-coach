"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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

type SearchJob = {
  playerKey: string;
  status: "idle" | "running" | "completed" | "error";
  phase: string;
  checked: number;
  total: number;
  newVodsFound: number;
  startedAt: number;
  finishedAt: number | null;
  error: string | null;
};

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
  const [readyIdentity, setReadyIdentity] = useState(false);

  const [groups, setGroups] = useState<MatchGroup[]>([]);
  const [job, setJob] = useState<SearchJob | null>(null);
  const [loadedCache, setLoadedCache] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [activeMatchId, setActiveMatchId] = useState<string | null>(null);
  const [selectedKillId, setSelectedKillId] = useState<number | null>(null);
  const [activePerspective, setActivePerspective] = useState<KillPerspectiveMapping | null>(null);
  const [leadInSeconds, setLeadInSeconds] = useState(5);
  const [seekNonce, setSeekNonce] = useState(0);

  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pollRef = useRef<(name: string, tag: string, reg: string) => Promise<void>>(async () => {});
  const isRunning = job?.status === "running";

  const clearPoll = () => {
    if (pollTimerRef.current) {
      clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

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
      if (filled) {
        setReadyIdentity(true);
      } else {
        fetch("/api/config")
          .then((r) => r.json())
          .then((cfg: { riotName?: string; riotTag?: string; riotRegion?: string }) => {
            if (cancelled) return;
            if (cfg.riotName && cfg.riotTag) {
              setRiotIdInput(formatRiotId(cfg.riotName, cfg.riotTag));
            }
            if (cfg.riotRegion) setRegion(cfg.riotRegion);
            setReadyIdentity(true);
          })
          .catch(() => {
            if (!cancelled) setReadyIdentity(true);
          });
      }
    });
    return () => {
      cancelled = true;
      clearPoll();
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
        if (!json.detail.perspectives.length) return null;

        const linkParticipant = new Map<number, string>();
        for (const p of json.detail.perspectives) {
          if (p.link.id && p.participant?.puuid) {
            linkParticipant.set(p.link.id, p.participant.puuid);
          }
        }

        const cards: MatchVideoCard[] = [];
        for (const kill of json.detail.kills) {
          for (const perspective of kill.perspectives) {
            const streamerPuuid = linkParticipant.get(perspective.matchVodLinkId);
            // Only show kills I performed ON that streamer (never unrelated match kills)
            if (streamerPuuid && kill.victimPuuid !== streamerPuuid) continue;
            cards.push({ matchId: match.matchId, kill, perspective });
          }
        }
        if (!cards.length) return null;
        return { match, detail: json.detail, cards };
      }),
    );

    return results.filter((g): g is MatchGroup => g !== null);
  }, []);

  const pollStatus = useCallback(
    async (name: string, tag: string, reg: string) => {
      try {
        const params = new URLSearchParams({ name, tag, region: reg });
        const res = await fetch(`/api/pov/search?${params.toString()}`, { cache: "no-store" });
        const json = (await res.json()) as {
          ok: boolean;
          job?: SearchJob | null;
          matches?: MatchLibraryItem[];
          defaultLeadInSeconds?: number;
          error?: string;
        };
        if (!json.ok) {
          setError(json.error || "Could not load cached results.");
          return;
        }
        if (typeof json.defaultLeadInSeconds === "number") {
          setLeadInSeconds(json.defaultLeadInSeconds);
        }
        if (json.job !== undefined) {
          setJob(json.job);
        }
        if (json.job?.status === "error" && json.job.error) {
          setError(json.job.error);
        }
        const built = await buildGroups(json.matches ?? []);
        setGroups(built);
        setLoadedCache(true);

        if (json.job?.status === "running") {
          clearPoll();
          pollTimerRef.current = setTimeout(() => {
            void pollRef.current(name, tag, reg);
          }, 2000);
        }
      } catch {
        // Keep current cached view if a transient poll fails
      }
    },
    [buildGroups],
  );

  useEffect(() => {
    pollRef.current = pollStatus;
  }, [pollStatus]);

  // Immediately load cached results + resume polling if a backend search is already running
  useEffect(() => {
    if (!readyIdentity) return;
    const parsed = parseRiotId(riotIdInput);
    if (!parsed.name || !parsed.tag) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) void pollStatus(parsed.name, parsed.tag, region);
    });
    return () => {
      cancelled = true;
      clearPoll();
    };
    // Only auto-load once identity is ready on mount / region change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readyIdentity]);

  const handleSearch = useCallback(async () => {
    if (isRunning) return;
    const parsed = parseRiotId(riotIdInput);
    if (!parsed.name || !parsed.tag) {
      setError("Enter a Riot ID as Name#Tag.");
      return;
    }

    setError(null);
    try {
      const res = await fetch("/api/pov/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: parsed.name, tag: parsed.tag, region }),
      });
      const json = (await res.json()) as {
        ok: boolean;
        started?: boolean;
        job?: SearchJob;
        matches?: MatchLibraryItem[];
        error?: string;
      };
      if (!json.ok) {
        setError(json.error || "Search failed.");
        return;
      }
      if (json.job) setJob(json.job);
      const built = await buildGroups(json.matches ?? []);
      setGroups(built);
      setLoadedCache(true);

      if (json.job?.status === "running") {
        clearPoll();
        pollTimerRef.current = setTimeout(() => {
          void pollStatus(parsed.name, parsed.tag, region);
        }, 1500);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Search failed.");
    }
  }, [isRunning, riotIdInput, region, buildGroups, pollStatus]);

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
              disabled={isRunning}
              className="btn-primary rounded-xl px-6 py-2.5 text-sm"
            >
              {isRunning ? "Searching…" : "Search"}
            </button>
          </form>

          {error && (
            <p className="mt-3 text-xs text-[var(--bad)]">{error}</p>
          )}
          {job?.phase && !error && (
            <p className="mt-3 text-xs text-[var(--muted)]">{job.phase}</p>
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

        {/* Map-Grouped Video Grid — ONLY shows matches with verified/available videos */}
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
        ) : loadedCache && !isRunning && !error ? (
          <div className="glass rounded-2xl p-8 text-center text-sm text-[var(--muted)]">
            No videos found yet.
          </div>
        ) : null}
      </div>
    </div>
  );
}
