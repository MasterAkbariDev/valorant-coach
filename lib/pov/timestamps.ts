export const DEFAULT_LEAD_IN_SECONDS = 5;

/**
 * Formats milliseconds into HH:MM:SS (always zero-padded).
 */
export function msToClock(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return [hours, minutes, seconds].map((part) => String(part).padStart(2, "0")).join(":");
}

/**
 * Formats round-relative milliseconds into M:SS.
 */
export function msToRoundClock(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/**
 * Formats seconds into Twitch timestamp query format, e.g. 5070 -> "1h24m30s".
 */
export function secondsToTwitchParam(totalSecondsInput: number): string {
  const totalSeconds = Math.max(0, Math.floor(totalSecondsInput));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const parts: string[] = [];
  if (hours > 0) parts.push(`${hours}h`);
  if (minutes > 0 || hours > 0) parts.push(`${minutes}m`);
  parts.push(`${seconds}s`);
  return parts.join("");
}

/**
 * Parses a Twitch Helix duration string (e.g. "3h12m45s", "45m10s", "59s") into seconds.
 */
export function parseTwitchDurationToSeconds(duration: string): number {
  const trimmed = duration.trim().toLowerCase();
  if (!trimmed) return 0;
  const match = trimmed.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/);
  if (!match || (!match[1] && !match[2] && !match[3])) return 0;
  const hours = Number(match[1] ?? 0);
  const minutes = Number(match[2] ?? 0);
  const seconds = Number(match[3] ?? 0);
  return hours * 3600 + minutes * 60 + seconds;
}

/**
 * Parses flexible VOD timestamp input ("01:24:35", "24:35", "1h24m35s", "5075") into ms.
 * Returns null if the input is invalid.
 */
export function parseVodTimestampToMs(input: string): number | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  // Twitch style: 1h24m35s
  if (/[hms]/i.test(trimmed)) {
    const secs = parseTwitchDurationToSeconds(trimmed);
    return secs > 0 || /^0+s$/i.test(trimmed) ? secs * 1000 : null;
  }

  // Colon style: HH:MM:SS or MM:SS
  if (trimmed.includes(":")) {
    const parts = trimmed.split(":").map((part) => part.trim());
    if (parts.length < 2 || parts.length > 3) return null;
    if (parts.some((part) => !/^\d+$/.test(part))) return null;
    const nums = parts.map(Number);
    const [hours, minutes, seconds] = nums.length === 3 ? nums : [0, nums[0], nums[1]];
    if (minutes >= 60 || seconds >= 60) return null;
    return (hours * 3600 + minutes * 60 + seconds) * 1000;
  }

  // Plain integer seconds
  if (/^\d+$/.test(trimmed)) {
    return Number(trimmed) * 1000;
  }

  return null;
}

/**
 * Computes the playback seek position in whole seconds, starting `leadInSeconds` before
 * the actual event timestamp and clamping at 0.
 */
export function computeSeekSeconds(
  vodTimestampMs: number,
  leadInSeconds: number = DEFAULT_LEAD_IN_SECONDS,
): number {
  const safeEventSeconds = Math.max(0, Math.floor(vodTimestampMs / 1000));
  const safeLeadIn = Number.isFinite(leadInSeconds) && leadInSeconds > 0 ? Math.floor(leadInSeconds) : 0;
  return Math.max(0, safeEventSeconds - safeLeadIn);
}

/**
 * Appends Twitch `t=` deep-link parameter to a VOD URL.
 */
export function buildTwitchVodUrl(baseUrl: string, seekSeconds: number): string {
  const fallback = baseUrl.trim();
  if (!fallback) return "";
  try {
    const url = new URL(fallback);
    url.searchParams.set("t", secondsToTwitchParam(seekSeconds));
    return url.toString();
  } catch {
    const separator = fallback.includes("?") ? "&" : "?";
    return `${fallback}${separator}t=${secondsToTwitchParam(seekSeconds)}`;
  }
}

export type ParsedVodUrl =
  | {
      provider: "twitch";
      vodId: string;
      rawId: string;
      canonicalUrl: string;
    }
  | {
      provider: "youtube";
      vodId: string;
      rawId: string;
      canonicalUrl: string;
    };

/**
 * Parses a direct Twitch VOD URL or YouTube video/live URL with zero API credentials.
 * YouTube IDs are stored prefixed with `yt:` so they coexist cleanly in the same VOD table.
 */
export function parseVodUrl(input: string): ParsedVodUrl | null {
  const raw = input.trim();
  if (!raw) return null;

  const withProtocol = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  let url: URL;
  try {
    url = new URL(withProtocol);
  } catch {
    return null;
  }

  const host = url.hostname.toLowerCase();

  // Twitch VOD: https://www.twitch.tv/videos/123456789
  if (host === "twitch.tv" || host === "www.twitch.tv" || host === "m.twitch.tv") {
    const match = url.pathname.match(/\/videos\/(\d+)/i);
    if (!match) return null;
    const rawId = match[1];
    return {
      provider: "twitch",
      vodId: rawId,
      rawId,
      canonicalUrl: `https://www.twitch.tv/videos/${rawId}`,
    };
  }

  // YouTube: watch?v=..., youtu.be/..., youtube.com/live/..., youtube.com/embed/...
  if (
    host === "youtube.com" ||
    host === "www.youtube.com" ||
    host === "m.youtube.com" ||
    host === "youtu.be"
  ) {
    let rawId = "";
    if (host === "youtu.be") {
      rawId = url.pathname.split("/").filter(Boolean)[0] ?? "";
    } else if (url.pathname.startsWith("/watch")) {
      rawId = url.searchParams.get("v") ?? "";
    } else {
      const seg = url.pathname.match(/\/(?:live|embed|shorts)\/([A-Za-z0-9_-]{6,20})/);
      if (seg) rawId = seg[1];
    }

    if (!/^[A-Za-z0-9_-]{6,20}$/.test(rawId)) return null;
    return {
      provider: "youtube",
      vodId: `yt:${rawId}`,
      rawId,
      canonicalUrl: `https://www.youtube.com/watch?v=${rawId}`,
    };
  }

  return null;
}

export function isYouTubeVodId(vodId: string): boolean {
  return vodId.startsWith("yt:");
}

export function extractYouTubeVideoId(vodId: string): string {
  return vodId.startsWith("yt:") ? vodId.slice(3) : vodId;
}

/**
 * Builds a timestamped deep-link for either a Twitch VOD or a YouTube video.
 */
export function buildVodDeepLink(vodId: string, seekSeconds: number): string {
  const safeSeconds = Math.max(0, Math.floor(seekSeconds));
  if (isYouTubeVodId(vodId)) {
    const videoId = extractYouTubeVideoId(vodId);
    return `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}&t=${safeSeconds}s`;
  }
  return buildTwitchVodUrl(`https://www.twitch.tv/videos/${vodId}`, safeSeconds);
}

/**
 * Extracts a normalized Twitch login from a username, @handle, or twitch.tv URL.
 * Does NOT guess or alter unrelated Riot IDs.
 */
export function extractTwitchLoginFromInput(input: string): string | null {
  const raw = input.trim();
  if (!raw) return null;

  let candidate = raw;
  if (candidate.includes("twitch.tv")) {
    const withProtocol = /^https?:\/\//i.test(candidate) ? candidate : `https://${candidate}`;
    try {
      const url = new URL(withProtocol);
      const hostname = url.hostname.toLowerCase();
      if (hostname !== "twitch.tv" && hostname !== "www.twitch.tv" && hostname !== "m.twitch.tv") {
        return null;
      }
      const firstSegment = url.pathname.split("/").filter(Boolean)[0] ?? "";
      candidate = firstSegment;
    } catch {
      return null;
    }
  }

  candidate = candidate.replace(/^@/, "").toLowerCase();
  if (!/^[a-z0-9][a-z0-9_]{1,24}$/.test(candidate)) {
    return null;
  }
  return candidate;
}
