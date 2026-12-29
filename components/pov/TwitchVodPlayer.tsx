"use client";

import { useEffect, useId, useRef, useState } from "react";
import {
  buildVodDeepLink,
  computeSeekSeconds,
  extractYouTubeVideoId,
  isYouTubeVodId,
  msToClock,
} from "@/lib/pov/timestamps";
import type { KillEventView, KillPerspectiveMapping } from "@/lib/pov/types";

type TwitchPlayerInstance = {
  seek: (seconds: number) => void;
  play: () => void;
  pause: () => void;
  addEventListener: (event: string, cb: () => void) => void;
};

type YouTubePlayerInstance = {
  seekTo: (seconds: number, allowSeekAhead?: boolean) => void;
  playVideo: () => void;
  loadVideoById?: (videoId: string, startSeconds?: number) => void;
  destroy?: () => void;
};

type TwitchGlobal = {
  Player: {
    new (
      elementId: string,
      options: {
        video: string;
        width: string | number;
        height: string | number;
        parent: string[];
        autoplay?: boolean;
        controls?: boolean;
      },
    ): TwitchPlayerInstance;
    READY: string;
    PLAYING: string;
  };
};

type YouTubeGlobal = {
  Player: new (
    elementId: string,
    options: {
      videoId: string;
      width?: string | number;
      height?: string | number;
      playerVars?: Record<string, string | number>;
      events?: {
        onReady?: () => void;
      };
    },
  ) => YouTubePlayerInstance;
};

declare global {
  interface Window {
    Twitch?: TwitchGlobal;
    YT?: YouTubeGlobal;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let twitchSdkPromise: Promise<void> | null = null;
let youtubeSdkPromise: Promise<void> | null = null;

function loadTwitchEmbedSdk(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if (window.Twitch?.Player) return Promise.resolve();
  if (twitchSdkPromise) return twitchSdkPromise;

  twitchSdkPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://player.twitch.tv/js/embed/v1.js"]',
    );
    if (existing) {
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener(
        "error",
        () => reject(new Error("Twitch embed SDK failed to load.")),
        { once: true },
      );
      return;
    }
    const script = document.createElement("script");
    script.src = "https://player.twitch.tv/js/embed/v1.js";
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Twitch embed SDK failed to load."));
    document.head.appendChild(script);
  });

  return twitchSdkPromise;
}

function loadYouTubeIframeSdk(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if (window.YT?.Player) return Promise.resolve();
  if (youtubeSdkPromise) return youtubeSdkPromise;

  youtubeSdkPromise = new Promise<void>((resolve, reject) => {
    const prevReady = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prevReady?.();
      resolve();
    };
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://www.youtube.com/iframe_api"]',
    );
    if (existing) return;
    const script = document.createElement("script");
    script.src = "https://www.youtube.com/iframe_api";
    script.async = true;
    script.onerror = () => reject(new Error("YouTube IFrame API failed to load."));
    document.head.appendChild(script);
  });

  return youtubeSdkPromise;
}

function confidenceBadgeClass(level: KillPerspectiveMapping["confidenceLevel"]) {
  if (level === "verified") {
    return "border-[var(--good)]/40 bg-[var(--good)]/15 text-[var(--good)]";
  }
  if (level === "estimated") {
    return "border-[var(--warn)]/40 bg-[var(--warn)]/15 text-[var(--warn)]";
  }
  return "border-[var(--bad)]/40 bg-[var(--bad)]/15 text-[var(--bad)]";
}

export default function TwitchVodPlayer({
  selectedKill,
  activePerspective,
  leadInSeconds,
  onLeadInChange,
  onSelectPerspective,
  onPrevKill,
  onNextKill,
  hasPrevKill,
  hasNextKill,
  seekNonce,
}: {
  selectedKill: KillEventView | null;
  activePerspective: KillPerspectiveMapping | null;
  leadInSeconds: number;
  onLeadInChange: (seconds: number) => void;
  onSelectPerspective: (mapping: KillPerspectiveMapping) => void;
  onPrevKill: () => void;
  onNextKill: () => void;
  hasPrevKill: boolean;
  hasNextKill: boolean;
  seekNonce: number;
}) {
  const reactId = useId().replace(/:/g, "");
  const containerId = `vod-player-${reactId}`;

  const twitchPlayerRef = useRef<TwitchPlayerInstance | null>(null);
  const ytPlayerRef = useRef<YouTubePlayerInstance | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const loadedVodIdRef = useRef<string | null>(null);
  const readyRef = useRef(false);
  const pendingSeekRef = useRef<number | null>(null);

  const [sdkErrorState, setSdkErrorState] = useState<{ vodId: string; message: string } | null>(null);
  const [localVideoUrl, setLocalVideoUrl] = useState<string | null>(null);
  const [localVideoName, setLocalVideoName] = useState<string | null>(null);

  const seekSeconds = activePerspective
    ? computeSeekSeconds(activePerspective.vodTimestampMs, leadInSeconds)
    : 0;

  const vodId = activePerspective?.vodId ?? null;
  const isYouTube = vodId ? isYouTubeVodId(vodId) : false;
  const sdkError = sdkErrorState && sdkErrorState.vodId === vodId ? sdkErrorState.message : null;

  // Cleanup local object URL on unmount or replacement
  useEffect(() => {
    return () => {
      if (localVideoUrl) URL.revokeObjectURL(localVideoUrl);
    };
  }, [localVideoUrl]);

  // Load & initialize Twitch or YouTube embed when vodId changes (skip if local video is active)
  useEffect(() => {
    if (localVideoUrl || !vodId) {
      twitchPlayerRef.current = null;
      ytPlayerRef.current = null;
      loadedVodIdRef.current = null;
      readyRef.current = false;
      return;
    }

    let cancelled = false;
    pendingSeekRef.current = seekSeconds;

    if (isYouTube) {
      const videoId = extractYouTubeVideoId(vodId);
      loadYouTubeIframeSdk()
        .then(() => {
          if (cancelled || !window.YT?.Player) return;
          setSdkErrorState(null);
          const container = document.getElementById(containerId);
          if (!container) return;

          if (loadedVodIdRef.current === vodId && ytPlayerRef.current) {
            if (readyRef.current) {
              ytPlayerRef.current.seekTo(seekSeconds, true);
              ytPlayerRef.current.playVideo();
              pendingSeekRef.current = null;
            }
            return;
          }

          twitchPlayerRef.current = null;
          ytPlayerRef.current?.destroy?.();
          container.innerHTML = `<div id="${containerId}-yt" style="width:100%;height:100%"></div>`;
          readyRef.current = false;
          loadedVodIdRef.current = vodId;

          const player = new window.YT.Player(`${containerId}-yt`, {
            videoId,
            width: "100%",
            height: "100%",
            playerVars: {
              autoplay: 1,
              start: seekSeconds,
              rel: 0,
            },
            events: {
              onReady: () => {
                readyRef.current = true;
                if (pendingSeekRef.current !== null) {
                  const target = pendingSeekRef.current;
                  pendingSeekRef.current = null;
                  player.seekTo(target, true);
                  player.playVideo();
                }
              },
            },
          });

          ytPlayerRef.current = player;
        })
        .catch((err) => {
          if (!cancelled) {
            setSdkErrorState({
              vodId,
              message: err instanceof Error ? err.message : "Could not load YouTube player.",
            });
          }
        });
    } else {
      loadTwitchEmbedSdk()
        .then(() => {
          if (cancelled || !window.Twitch?.Player) return;
          setSdkErrorState(null);
          const container = document.getElementById(containerId);
          if (!container) return;

          if (loadedVodIdRef.current === vodId && twitchPlayerRef.current) {
            if (readyRef.current) {
              twitchPlayerRef.current.seek(seekSeconds);
              twitchPlayerRef.current.play();
              pendingSeekRef.current = null;
            }
            return;
          }

          ytPlayerRef.current?.destroy?.();
          ytPlayerRef.current = null;
          container.innerHTML = "";
          readyRef.current = false;
          loadedVodIdRef.current = vodId;

          const player = new window.Twitch.Player(containerId, {
            video: vodId,
            width: "100%",
            height: "100%",
            parent: [window.location.hostname || "localhost"],
            autoplay: true,
            controls: true,
          });

          const applyPendingSeek = () => {
            readyRef.current = true;
            if (pendingSeekRef.current !== null) {
              const target = pendingSeekRef.current;
              pendingSeekRef.current = null;
              player.seek(target);
              player.play();
            }
          };

          player.addEventListener(window.Twitch.Player.READY, applyPendingSeek);
          player.addEventListener(window.Twitch.Player.PLAYING, () => {
            if (pendingSeekRef.current !== null) {
              const target = pendingSeekRef.current;
              pendingSeekRef.current = null;
              player.seek(target);
            }
          });

          twitchPlayerRef.current = player;
        })
        .catch((err) => {
          if (!cancelled) {
            setSdkErrorState({
              vodId,
              message: err instanceof Error ? err.message : "Could not load Twitch player.",
            });
          }
        });
    }

    return () => {
      cancelled = true;
    };
    // Intentionally keyed by vodId/isYouTube/localVideoUrl; explicit seeks handled below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vodId, isYouTube, localVideoUrl, containerId]);

  // Seek on kill click, lead-in change, or explicit replay trigger
  useEffect(() => {
    if (localVideoUrl && localVideoRef.current && activePerspective) {
      localVideoRef.current.currentTime = seekSeconds;
      void localVideoRef.current.play().catch(() => {});
      return;
    }

    if (!vodId || !activePerspective) return;
    if (loadedVodIdRef.current !== vodId || !readyRef.current) {
      pendingSeekRef.current = seekSeconds;
      return;
    }

    if (isYouTube && ytPlayerRef.current) {
      ytPlayerRef.current.seekTo(seekSeconds, true);
      ytPlayerRef.current.playVideo();
    } else if (!isYouTube && twitchPlayerRef.current) {
      twitchPlayerRef.current.seek(seekSeconds);
      twitchPlayerRef.current.play();
    }
  }, [vodId, isYouTube, seekSeconds, seekNonce, activePerspective, localVideoUrl]);

  function handleLocalFileChange(file: File | null) {
    if (!file) return;
    if (localVideoUrl) URL.revokeObjectURL(localVideoUrl);
    setLocalVideoUrl(URL.createObjectURL(file));
    setLocalVideoName(file.name);
  }

  if (!selectedKill || (!activePerspective && !localVideoUrl)) {
    return (
      <div className="glass rounded-2xl p-6 text-center">
        <p className="display text-lg font-semibold">Community POV Player</p>
        <p className="mt-2 text-sm text-[var(--muted)]">
          Add a direct <span className="text-[var(--text)]">Twitch VOD URL</span> or{" "}
          <span className="text-[var(--text)]">YouTube URL</span> below (no API key needed), or load a local recording to jump{" "}
          {leadInSeconds} seconds before each confirmed kill.
        </p>
        <label className="nav-pill mt-4 inline-flex cursor-pointer items-center gap-2 text-xs">
          <span>Load local video (.mp4 / .webm)</span>
          <input
            type="file"
            accept="video/*"
            className="hidden"
            onChange={(e) => handleLocalFileChange(e.target.files?.[0] ?? null)}
          />
        </label>
      </div>
    );
  }

  const deepLink = activePerspective
    ? buildVodDeepLink(activePerspective.vodId, seekSeconds)
    : null;

  return (
    <div className="glass overflow-hidden rounded-2xl">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] px-4 py-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-[var(--accent)]/18 px-2.5 py-0.5 text-xs font-semibold text-[var(--accent-2)]">
              Round {selectedKill.roundNumber}
            </span>
            <span className="text-sm font-semibold">
              {selectedKill.killerAgent} → {selectedKill.victimRiotId} ({selectedKill.victimAgent})
            </span>
            {activePerspective && (
              <span
                className={`rounded-full border px-2 py-0.5 text-[11px] font-medium capitalize ${confidenceBadgeClass(
                  activePerspective.confidenceLevel,
                )}`}
              >
                {activePerspective.confidenceLevel}
              </span>
            )}
            <span className="rounded-full border border-[var(--line)] px-2 py-0.5 text-[10px] uppercase text-[var(--muted)]">
              {localVideoUrl ? "Local" : isYouTube ? "YouTube" : "Twitch"}
            </span>
          </div>
          {activePerspective ? (
            <p className="mt-1 text-xs text-[var(--muted)]">
              Kill at <span className="font-mono text-[var(--text)]">{msToClock(activePerspective.vodTimestampMs)}</span>
              {" · "}
              Starts at <span className="font-mono text-[var(--text)]">{msToClock(seekSeconds * 1000)}</span>
              {` (-${leadInSeconds}s lead-in)`}
              {" · "}
              Weapon: {selectedKill.weaponName}
            </p>
          ) : (
            <p className="mt-1 text-xs text-[var(--muted)]">
              Local video: {localVideoName} · Weapon: {selectedKill.weaponName}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-xs text-[var(--muted)]">
            Lead-in
            <select
              value={leadInSeconds}
              onChange={(e) => onLeadInChange(Number(e.target.value))}
              className="rounded-lg border border-[var(--line)] bg-[var(--bg-2)] px-2 py-1 text-xs text-[var(--text)]"
            >
              {[3, 5, 8, 10, 15].map((sec) => (
                <option key={sec} value={sec}>
                  {sec}s
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            onClick={onPrevKill}
            disabled={!hasPrevKill}
            className="nav-pill disabled:opacity-40"
          >
            ← Prev kill
          </button>
          <button
            type="button"
            onClick={onNextKill}
            disabled={!hasNextKill}
            className="nav-pill disabled:opacity-40"
          >
            Next kill →
          </button>
          <label className="nav-pill cursor-pointer text-xs">
            <span>{localVideoUrl ? "Swap local" : "Local file"}</span>
            <input
              type="file"
              accept="video/*"
              className="hidden"
              onChange={(e) => handleLocalFileChange(e.target.files?.[0] ?? null)}
            />
          </label>
          {localVideoUrl && (
            <button
              type="button"
              onClick={() => {
                URL.revokeObjectURL(localVideoUrl);
                setLocalVideoUrl(null);
                setLocalVideoName(null);
              }}
              className="nav-pill text-xs"
            >
              Exit local
            </button>
          )}
          {deepLink && !localVideoUrl && (
            <a
              href={deepLink}
              target="_blank"
              rel="noopener noreferrer"
              className="nav-pill"
            >
              Open on {isYouTube ? "YouTube" : "Twitch"} ↗
            </a>
          )}
        </div>
      </div>

      <div className="relative aspect-video w-full bg-black">
        {localVideoUrl ? (
          <video
            ref={localVideoRef}
            src={localVideoUrl}
            controls
            className="h-full w-full"
          />
        ) : sdkError && deepLink ? (
          <div className="grid h-full place-items-center p-6 text-center">
            <div>
              <p className="text-sm text-[var(--bad)]">{sdkError}</p>
              <a
                href={deepLink}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-primary mt-3 inline-flex rounded-xl px-4 py-2 text-sm"
              >
                Watch at {msToClock(seekSeconds * 1000)} on {isYouTube ? "YouTube" : "Twitch"}
              </a>
            </div>
          </div>
        ) : (
          <div id={containerId} className="h-full w-full" />
        )}
      </div>

      {selectedKill.perspectives.length > 0 && !localVideoUrl && (
        <div className="flex flex-wrap items-center gap-2 border-t border-[var(--line)] px-4 py-3">
          <span className="text-xs font-medium uppercase tracking-wider text-[var(--muted)]">
            Perspectives:
          </span>
          {selectedKill.perspectives.map((p) => {
            const active = activePerspective?.matchVodLinkId === p.matchVodLinkId;
            const sourceLabel = isYouTubeVodId(p.vodId) ? "YT" : "TTV";
            return (
              <button
                key={p.matchVodLinkId}
                type="button"
                onClick={() => onSelectPerspective(p)}
                className={`rounded-full border px-3 py-1 text-xs font-medium transition ${
                  active
                    ? "border-[var(--accent)] bg-[var(--accent)]/18 text-[var(--text)]"
                    : "border-[var(--line)] text-[var(--muted)] hover:border-[var(--accent)]/50 hover:text-[var(--text)]"
                }`}
              >
                [{sourceLabel}] {p.channelDisplayName}
                {p.isOpponentPerspective ? " (Enemy)" : " (Team)"}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
