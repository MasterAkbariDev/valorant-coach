"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import AppHeader, { applyTheme } from "@/components/AppHeader";
import { useValorantContent } from "@/hooks/useValorantContent";
import { LAST_PLAYER_KEY, THEME_KEY, type ThemeId } from "@/lib/player-session";
import { parseRiotId, REGIONS } from "@/lib/riot-id";
import type {
  KillEventView,
  KillPerspectiveMapping,
  MatchDetailView,
  MatchLibraryItem,
  MatchPerspectiveView,
} from "@/lib/pov/types";
import KillTimeline from "./KillTimeline";
import MatchDetailsPanel from "./MatchDetailsPanel";
import MatchLibrary from "./MatchLibrary";
import TwitchVodPlayer from "./TwitchVodPlayer";

export default function PovFinderClient() {
  const content = useValorantContent();
  const [theme, setTheme] = useState<ThemeId>("crimson");
  const [riotIdInput, setRiotIdInput] = useState("");
  const [region, setRegion] = useState("eu");

  const [matches, setMatches] = useState<MatchLibraryItem[]>([]);
  const [selectedMatchId, setSelectedMatchId] = useState<string | null>(null);
  const [detail, setDetail] = useState<MatchDetailView | null>(null);

  const [selectedKillId, setSelectedKillId] = useState<number | null>(null);
  const [activePerspective, setActivePerspective] = useState<KillPerspectiveMapping | null>(null);
  const [leadInSeconds, setLeadInSeconds] = useState(5);
  const [seekNonce, setSeekNonce] = useState(0);

  const [twitchConfigured, setTwitchConfigured] = useState(true);
  const [loadingMatches, setLoadingMatches] = useState(false);
  const [discovering, setDiscovering] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      try {
        const savedTheme = localStorage.getItem(THEME_KEY) as ThemeId | null;
        if (savedTheme) {
          setTheme(savedTheme);
          applyTheme(savedTheme);
        }
        const savedPlayer = localStorage.getItem(LAST_PLAYER_KEY);
        if (savedPlayer) {
          const parsed = JSON.parse(savedPlayer) as { riotId?: string; region?: string };
          if (parsed.riotId) setRiotIdInput(parsed.riotId);
          if (parsed.region) setRegion(parsed.region);
        }
      } catch {
        // ignore storage failures
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const loadMatchDetail = useCallback(async (matchId: string) => {
    setError(null);
    const res = await fetch(`/api/pov/matches/${encodeURIComponent(matchId)}`, {
      cache: "no-store",
    });
    const json = (await res.json()) as {
      ok: boolean;
      detail?: MatchDetailView;
      error?: string;
    };
    if (!json.ok || !json.detail) {
      setError(json.error || "Could not load match details.");
      return;
    }
    setDetail(json.detail);
    setTwitchConfigured(json.detail.twitchConfigured);
    setLeadInSeconds(json.detail.defaultLeadInSeconds || 5);

    const firstPlayable = json.detail.kills.find((k) => k.perspectives.length > 0) ?? json.detail.kills[0] ?? null;
    if (firstPlayable) {
      setSelectedKillId(firstPlayable.id ?? null);
      setActivePerspective(firstPlayable.perspectives[0] ?? null);
    } else {
      setSelectedKillId(null);
      setActivePerspective(null);
    }
  }, []);

  const loadLibrary = useCallback(
    async (sync: boolean) => {
      const parsed = parseRiotId(riotIdInput);
      if (!parsed.name || !parsed.tag) {
        setError("Enter a Riot ID as Name#Tag, for example TenZ#NA1.");
        return;
      }
      setLoadingMatches(true);
      setError(null);
      setMessage(null);
      try {
        const params = new URLSearchParams({
          name: parsed.name,
          tag: parsed.tag,
          region,
        });
        if (sync) params.set("sync", "1");

        const res = await fetch(`/api/pov/matches?${params.toString()}`, { cache: "no-store" });
        const json = (await res.json()) as {
          ok: boolean;
          matches?: MatchLibraryItem[];
          warnings?: string[];
          error?: string;
          twitchConfigured?: boolean;
          defaultLeadInSeconds?: number;
        };

        if (!json.ok) {
          setError(json.error || "Failed to load matches.");
          return;
        }

        const list = json.matches ?? [];
        setMatches(list);
        if (typeof json.twitchConfigured === "boolean") {
          setTwitchConfigured(json.twitchConfigured);
        }
        if (typeof json.defaultLeadInSeconds === "number") {
          setLeadInSeconds(json.defaultLeadInSeconds);
        }
        if (json.warnings?.length) {
          setMessage(json.warnings.join(" "));
        }
        if (list.length > 0) {
          const targetId = selectedMatchId && list.some((m) => m.matchId === selectedMatchId)
            ? selectedMatchId
            : list[0].matchId;
          setSelectedMatchId(targetId);
          await loadMatchDetail(targetId);
        } else {
          setSelectedMatchId(null);
          setDetail(null);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load matches.");
      } finally {
        setLoadingMatches(false);
      }
    },
    [riotIdInput, region, selectedMatchId, loadMatchDetail],
  );

  const selectedKill = useMemo(
    () => detail?.kills.find((k) => k.id === selectedKillId) ?? null,
    [detail, selectedKillId],
  );

  const playableKills = useMemo(
    () => detail?.kills.filter((k) => k.perspectives.length > 0) ?? [],
    [detail],
  );

  const playableIndex = playableKills.findIndex((k) => k.id === selectedKillId);

  function handleSelectKill(kill: KillEventView) {
    setSelectedKillId(kill.id ?? null);
    if (kill.perspectives.length > 0) {
      const keepSameChannel = activePerspective
        ? kill.perspectives.find((p) => p.matchVodLinkId === activePerspective.matchVodLinkId)
        : undefined;
      setActivePerspective(keepSameChannel ?? kill.perspectives[0]);
      setSeekNonce((n) => n + 1);
    } else {
      setActivePerspective(null);
    }
  }

  function handleSelectPerspectiveFromDetails(perspective: MatchPerspectiveView) {
    if (!detail) return;
    const matchKill = detail.kills.find((k) =>
      k.perspectives.some((m) => m.matchVodLinkId === perspective.link.id),
    );
    if (!matchKill) {
      setMessage("No confirmed kill events are mapped to that VOD yet.");
      return;
    }
    const mapping = matchKill.perspectives.find(
      (m) => m.matchVodLinkId === perspective.link.id,
    );
    if (!mapping) return;
    setSelectedKillId(matchKill.id ?? null);
    setActivePerspective(mapping);
    setSeekNonce((n) => n + 1);
  }

  async function handleDiscover() {
    if (!selectedMatchId) return;
    setDiscovering(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch(
        `/api/pov/matches/${encodeURIComponent(selectedMatchId)}/discover`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ leadInSeconds }),
        },
      );
      const json = (await res.json()) as {
        ok: boolean;
        detail?: MatchDetailView;
        result?: { warnings?: string[]; vodsMatched?: number; mappedKills?: number };
        error?: string;
      };
      if (json.detail) setDetail(json.detail);
      if (json.result?.warnings?.length) {
        setMessage(json.result.warnings.join(" "));
      } else if (json.result) {
        setMessage(
          `Found ${json.result.vodsMatched ?? 0} covering VOD(s) and mapped ${json.result.mappedKills ?? 0} kill timestamp(s).`,
        );
      }
      if (!json.ok && json.error) setError(json.error);
      await loadLibrary(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "VOD discovery failed.");
    } finally {
      setDiscovering(false);
    }
  }

  async function handleAddAnchor(linkId: number, matchElapsedMs: number, vodTimestamp: string) {
    setError(null);
    setMessage(null);
    const res = await fetch(`/api/pov/sync/${linkId}/anchors`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ matchElapsedMs, vodTimestamp, leadInSeconds }),
    });
    const json = (await res.json()) as {
      ok: boolean;
      error?: string;
      detail?: MatchDetailView;
    };
    if (!json.ok) {
      setError(json.error || "Failed to save sync anchor.");
      return;
    }
    if (json.detail) {
      setDetail(json.detail);
      setMessage("Sync calibration anchor saved and kill timestamps updated.");
    }
  }

  async function handleAddManualVod(payload: {
    participantPuuid: string;
    vodUrl: string;
    channelName?: string;
    vodMatchStartTimestamp?: string;
  }) {
    if (!selectedMatchId) return;
    setError(null);
    setMessage(null);
    const res = await fetch("/api/pov/vods/manual", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        matchId: selectedMatchId,
        ...payload,
        leadInSeconds,
      }),
    });
    const json = (await res.json()) as {
      ok: boolean;
      error?: string;
      detail?: MatchDetailView;
      recomputed?: { mappedKillsCount?: number };
    };
    if (!json.ok) {
      setError(json.error || "Could not add VOD URL.");
      return;
    }
    if (json.detail) {
      setDetail(json.detail);
      const firstPlayable =
        json.detail.kills.find((k) => k.perspectives.length > 0) ?? null;
      if (firstPlayable) {
        setSelectedKillId(firstPlayable.id ?? null);
        setActivePerspective(firstPlayable.perspectives[0] ?? null);
        setSeekNonce((n) => n + 1);
      }
      setMessage(
        `Added VOD and mapped ${json.recomputed?.mappedKillsCount ?? 0} kill timestamp(s). Click any kill to jump -${leadInSeconds}s.`,
      );
    }
    await loadLibrary(false);
  }

  return (
    <div className="app-shell">
      <div className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
        <AppHeader
          theme={theme}
          onTheme={(next) => {
            setTheme(next);
            applyTheme(next);
          }}
          active="pov"
        />

        <section className="glass hero-card rounded-2xl p-5">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[var(--accent-2)]">
                Community POV Finder
              </p>
              <h2 className="display mt-1 text-2xl font-semibold">
                Watch your confirmed kills from streamers&apos; Twitch VODs
              </h2>
              <p className="mt-1 max-w-2xl text-sm text-[var(--muted)]">
                Strictly tracks your kills against opposing players, prioritizes enemy perspectives, and seeks{" "}
                {leadInSeconds} seconds before each elimination.
              </p>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void loadLibrary(true);
              }}
              className="flex flex-wrap items-center gap-2"
            >
              <input
                type="text"
                value={riotIdInput}
                onChange={(e) => setRiotIdInput(e.target.value)}
                placeholder="Name#Tag"
                className="w-48 rounded-xl border border-[var(--line)] bg-[var(--bg-2)] px-3 py-2 text-sm text-[var(--text)] placeholder:text-[var(--muted)]"
              />
              <select
                value={region}
                onChange={(e) => setRegion(e.target.value)}
                className="rounded-xl border border-[var(--line)] bg-[var(--bg-2)] px-3 py-2 text-sm uppercase text-[var(--text)]"
              >
                {REGIONS.map((r) => (
                  <option key={r} value={r}>
                    {r.toUpperCase()}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                disabled={loadingMatches}
                className="btn-primary rounded-xl px-4 py-2 text-sm"
              >
                {loadingMatches ? "Syncing…" : "Sync matches"}
              </button>
              <button
                type="button"
                disabled={loadingMatches}
                onClick={() => void loadLibrary(false)}
                className="nav-pill"
              >
                Load cached
              </button>
            </form>
          </div>

          {!twitchConfigured && (
            <div className="mt-4 rounded-xl border border-[var(--line)] bg-white/[0.04] px-3.5 py-2.5 text-xs text-[var(--muted)]">
              <span className="font-semibold text-[var(--text)]">No Twitch API key needed:</span>{" "}
              paste any direct <span className="text-[var(--text)]">Twitch VOD URL</span>,{" "}
              <span className="text-[var(--text)]">YouTube URL</span>, or load a{" "}
              <span className="text-[var(--text)]">local video file</span> directly in the player. (Optional: add{" "}
              <code>TWITCH_CLIENT_ID</code> / <code>TWITCH_CLIENT_SECRET</code> later for automatic Twitch VOD discovery.)
            </div>
          )}

          {error && (
            <div className="mt-4 rounded-xl border border-[var(--bad)]/40 bg-[var(--bad)]/10 px-3.5 py-2.5 text-xs text-[var(--bad)]">
              {error}
            </div>
          )}

          {message && (
            <div className="mt-4 rounded-xl border border-[var(--line)] bg-white/[0.04] px-3.5 py-2.5 text-xs text-[var(--text)]">
              {message}
            </div>
          )}
        </section>

        <div className="grid gap-6 lg:grid-cols-[320px_1fr]">
          <aside>
            <MatchLibrary
              matches={matches}
              selectedMatchId={selectedMatchId}
              onSelect={(matchId) => {
                setSelectedMatchId(matchId);
                void loadMatchDetail(matchId);
              }}
              content={content}
            />
          </aside>

          <main className="min-w-0 space-y-6">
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
                if (playableIndex > 0) handleSelectKill(playableKills[playableIndex - 1]);
              }}
              onNextKill={() => {
                if (playableIndex >= 0 && playableIndex < playableKills.length - 1) {
                  handleSelectKill(playableKills[playableIndex + 1]);
                }
              }}
              hasPrevKill={playableIndex > 0}
              hasNextKill={playableIndex >= 0 && playableIndex < playableKills.length - 1}
              seekNonce={seekNonce}
            />

            {detail ? (
              <>
                <MatchDetailsPanel
                  detail={detail}
                  onDiscover={() => void handleDiscover()}
                  discovering={discovering}
                  onAddAnchor={handleAddAnchor}
                  onAddManualVod={handleAddManualVod}
                  onSelectPerspective={handleSelectPerspectiveFromDetails}
                />
                <KillTimeline
                  kills={detail.kills}
                  selectedKillId={selectedKillId}
                  onSelectKill={handleSelectKill}
                  content={content}
                />
              </>
            ) : (
              <div className="glass rounded-2xl p-6 text-sm text-[var(--muted)]">
                Select a match from the Match Library to inspect participants, link Twitch channels, and browse confirmed kills.
              </div>
            )}
          </main>
        </div>
      </div>
    </div>
  );
}
