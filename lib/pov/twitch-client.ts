import { spawn } from "node:child_process";
import { getTwitchConfig, redactSecrets } from "@/lib/env";
import { parseTwitchDurationToSeconds } from "./timestamps.ts";
import type { PovTwitchChannel, PovTwitchVod, VodAvailabilityStatus } from "./types";

const TWITCH_TOKEN_URL = "https://id.twitch.tv/oauth2/token";
const TWITCH_HELIX_BASE = "https://api.twitch.tv/helix";

/**
 * Lightweight optional proxy fetch (uses system curl --compressed -K - when TWITCH_PROXY_URL is set,
 * e.g. http://127.0.0.1:10808 on iran). Passes auth headers via stdin so tokens never appear in argv.
 * Never downloads video bytes — JSON API metadata only.
 */
async function proxyFetch(
  url: string,
  init: { method?: string; headers?: Record<string, string>; body?: string },
  proxyUrl: string,
): Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }> {
  const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  const lines = [
    `url = "${esc(url)}"`,
    `proxy = "${esc(proxyUrl)}"`,
    `request = "${esc(init.method ?? "GET")}"`,
    `max-time = 20`,
    `write-out = "\\n__HTTP_STATUS__:%{http_code}"`,
  ];
  if (init.headers) {
    for (const [k, v] of Object.entries(init.headers)) {
      lines.push(`header = "${esc(`${k}: ${v}`)}"`);
    }
  }
  if (init.body !== undefined) {
    lines.push(`data-raw = "${esc(init.body)}"`);
  }

  const stdout = await new Promise<string>((resolve, reject) => {
    const child = spawn("curl", ["-sS", "--compressed", "-K", "-"], {
      stdio: ["pipe", "pipe", "pipe"],
    });
    let out = "";
    let err = "";
    child.stdout.on("data", (chunk: Buffer) => {
      out += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      err += chunk.toString("utf8");
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0 && !out.includes("__HTTP_STATUS__:")) {
        reject(new Error(err.trim() || `curl exited with code ${code}`));
      } else {
        resolve(out);
      }
    });
    child.stdin.write(lines.join("\n") + "\n");
    child.stdin.end();
  });

  const marker = "\n__HTTP_STATUS__:";
  const idx = stdout.lastIndexOf(marker);
  const status = idx >= 0 ? Number(stdout.slice(idx + marker.length).trim()) || 0 : 0;
  const bodyText = idx >= 0 ? stdout.slice(0, idx) : stdout;
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => {
      try {
        return JSON.parse(bodyText || "{}");
      } catch {
        return {};
      }
    },
  };
}

export class TwitchApiError extends Error {
  status: number;
  code: string;

  constructor(message: string, status: number, code = "twitch_error") {
    super(redactSecrets(message));
    this.name = "TwitchApiError";
    this.status = status;
    this.code = code;
  }

  get isConfigError() {
    return this.code === "not_configured";
  }

  get isRateLimit() {
    return this.status === 429;
  }
}

export type TwitchClientOptions = {
  clientId?: string;
  clientSecret?: string;
  fetchFn?: typeof fetch;
  nowFn?: () => number;
};

type CachedToken = {
  accessToken: string;
  expiresAtMs: number;
};

type TwitchUserRaw = {
  id: string;
  login: string;
  display_name: string;
  profile_image_url?: string;
  broadcaster_type?: string;
};

type TwitchVideoRaw = {
  id: string;
  user_id: string;
  title: string;
  url: string;
  created_at: string;
  duration: string;
  viewable?: string;
  thumbnail_url?: string;
  language?: string;
};

function mapAvailability(rawViewable: string | undefined): VodAvailabilityStatus {
  const v = (rawViewable ?? "").toLowerCase();
  if (v === "public") return "available";
  if (v === "private" || v === "subscriber" || v === "restricted") return "restricted";
  return "unknown";
}

function normalizeThumbnail(raw: string | undefined): string | null {
  if (!raw) return null;
  return raw.replace("%{width}", "480").replace("%{height}", "270");
}

export function createTwitchClient(options: TwitchClientOptions = {}) {
  const envCfg = getTwitchConfig();
  const clientId = options.clientId ?? envCfg.clientId;
  const clientSecret = options.clientSecret ?? envCfg.clientSecret;
  const proxyUrl = options.fetchFn ? "" : (process.env.TWITCH_PROXY_URL?.trim() || "");
  const fetchFn = options.fetchFn ?? fetch;
  const nowFn = options.nowFn ?? Date.now;

  async function doRequest(
    url: string,
    init: { method?: string; headers?: Record<string, string>; body?: string },
  ): Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }> {
    if (proxyUrl) {
      return proxyFetch(url, init, proxyUrl);
    }
    const resp = await fetchFn(url, {
      method: init.method,
      headers: init.headers,
      body: init.body,
      cache: "no-store",
    });
    return {
      ok: resp.ok,
      status: resp.status,
      json: () => resp.json().catch(() => ({})),
    };
  }

  let cachedToken: CachedToken | null = null;

  function assertConfigured() {
    if (!clientId || !clientSecret) {
      throw new TwitchApiError(
        "Twitch API credentials are not configured. Set TWITCH_CLIENT_ID and TWITCH_CLIENT_SECRET in .env.local.",
        503,
        "not_configured",
      );
    }
  }

  async function getAccessToken(forceRefresh = false): Promise<string> {
    assertConfigured();
    const now = nowFn();
    if (!forceRefresh && cachedToken && cachedToken.expiresAtMs > now + 60_000) {
      return cachedToken.accessToken;
    }

    const body = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: "client_credentials",
    });

    const response = await doRequest(TWITCH_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
    });

    const json = (await response.json().catch(() => ({}))) as {
      access_token?: string;
      expires_in?: number;
      message?: string;
    };

    if (!response.ok || !json.access_token) {
      throw new TwitchApiError(
        json.message || `Twitch token request failed (${response.status}).`,
        response.status,
        "token_failed",
      );
    }

    const expiresInMs = Math.max(60, Number(json.expires_in ?? 3600)) * 1000;
    cachedToken = {
      accessToken: json.access_token,
      expiresAtMs: now + expiresInMs,
    };
    return cachedToken.accessToken;
  }

  async function helixGet<T>(
    path: string,
    params: Record<string, string | string[] | number | undefined>,
    retried = false,
  ): Promise<T[]> {
    const token = await getAccessToken(retried);
    const url = new URL(`${TWITCH_HELIX_BASE}${path}`);
    for (const [key, value] of Object.entries(params)) {
      if (Array.isArray(value)) {
        for (const item of value) {
          if (item) url.searchParams.append(key, item);
        }
      } else if (value !== undefined && value !== "") {
        url.searchParams.set(key, String(value));
      }
    }

    const response = await doRequest(url.toString(), {
      headers: {
        "Client-Id": clientId,
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
      },
    });

    if (response.status === 401 && !retried) {
      cachedToken = null;
      return helixGet<T>(path, params, true);
    }

    if (response.status === 429) {
      throw new TwitchApiError("Twitch API rate limit reached. Try again shortly.", 429, "rate_limited");
    }

    const json = (await response.json().catch(() => ({}))) as { data?: T[]; message?: string };
    if (!response.ok) {
      throw new TwitchApiError(
        json.message || `Twitch API request failed (${response.status}).`,
        response.status,
        `http_${response.status}`,
      );
    }

    return Array.isArray(json.data) ? json.data : [];
  }

  async function getUsersByLogin(logins: string[]): Promise<PovTwitchChannel[]> {
    const normalized = [...new Set(logins.map((l) => l.trim().toLowerCase()).filter(Boolean))];
    if (!normalized.length) return [];

    const now = nowFn();
    const results: PovTwitchChannel[] = [];
    for (let i = 0; i < normalized.length; i += 100) {
      const chunk = normalized.slice(i, i + 100);
      const data = await helixGet<TwitchUserRaw>("/users", { login: chunk });
      for (const user of data) {
        results.push({
          twitchUserId: user.id,
          login: user.login.toLowerCase(),
          displayName: user.display_name || user.login,
          profileImageUrl: user.profile_image_url || null,
          broadcasterType: user.broadcaster_type ?? "",
          lastFetchedAt: now,
          createdAt: now,
        });
      }
    }
    return results;
  }

  async function getArchiveVodsForUser(
    userId: string,
    opts?: { first?: number },
  ): Promise<PovTwitchVod[]> {
    const now = nowFn();
    const data = await helixGet<TwitchVideoRaw>("/videos", {
      user_id: userId,
      type: "archive",
      first: Math.min(100, Math.max(1, opts?.first ?? 20)),
    });

    return data.map((video) => {
      const createdAtMs = Date.parse(video.created_at) || 0;
      const durationSeconds = parseTwitchDurationToSeconds(video.duration);
      const endedAtMs = createdAtMs > 0 ? createdAtMs + durationSeconds * 1000 : 0;
      return {
        vodId: video.id,
        twitchUserId: video.user_id,
        title: video.title || "Untitled VOD",
        url: video.url || `https://www.twitch.tv/videos/${video.id}`,
        durationSeconds,
        createdAtMs,
        endedAtMs,
        viewable: video.viewable ?? "public",
        thumbnailUrl: normalizeThumbnail(video.thumbnail_url),
        language: video.language || null,
        availabilityStatus: mapAvailability(video.viewable),
        lastCheckedAt: now,
        fetchedAt: now,
      };
    });
  }

  async function getVideoById(vodId: string): Promise<PovTwitchVod | null> {
    const data = await helixGet<TwitchVideoRaw>("/videos", { id: vodId });
    const video = data[0];
    if (!video) return null;
    const now = nowFn();
    const createdAtMs = Date.parse(video.created_at) || 0;
    const durationSeconds = parseTwitchDurationToSeconds(video.duration);
    return {
      vodId: video.id,
      twitchUserId: video.user_id,
      title: video.title || "Untitled VOD",
      url: video.url || `https://www.twitch.tv/videos/${video.id}`,
      durationSeconds,
      createdAtMs,
      endedAtMs: createdAtMs > 0 ? createdAtMs + durationSeconds * 1000 : 0,
      viewable: video.viewable ?? "public",
      thumbnailUrl: normalizeThumbnail(video.thumbnail_url),
      language: video.language || null,
      availabilityStatus: mapAvailability(video.viewable),
      lastCheckedAt: now,
      fetchedAt: now,
    };
  }

  return {
    isConfigured: Boolean(clientId && clientSecret),
    getUsersByLogin,
    getArchiveVodsForUser,
    getVideoById,
  };
}

export type TwitchClient = ReturnType<typeof createTwitchClient>;

let sharedClient: TwitchClient | null = null;
export function getSharedTwitchClient(): TwitchClient {
  if (!sharedClient) {
    sharedClient = createTwitchClient();
  }
  return sharedClient;
}
