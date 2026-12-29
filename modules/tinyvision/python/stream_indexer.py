"""Lightweight live VALORANT stream snapshot indexer for Twitch Helix.

Why this exists:
  Klips.live catches small non-partner streamers (like `waterfallvlrt`, 8 viewers)
  from days ago because it records active VALORANT streams while they are live.
  One API call returns up to 100 live streams; storing rows in `pov_live_snapshots`
  uses kilobytes and enables exact kill-window lookups later — zero Riot ID guessing.

Security:
  - Reads TWITCH_CLIENT_ID / TWITCH_CLIENT_SECRET from env or .env.local.
  - NEVER prints or stores secrets or access tokens.
"""

from __future__ import annotations

import argparse
import gzip
import json
import os
import sqlite3
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[3]
DB_PATH = REPO_ROOT / "data" / "coach.db"
VALORANT_GAME_ID = "516575"


def load_env() -> dict[str, str]:
    env: dict[str, str] = {}
    for fn in (".env.local", ".env"):
        p = REPO_ROOT / fn
        if not p.exists():
            continue
        for line in p.read_text(encoding="utf-8").splitlines():
            s = line.strip()
            if not s or s.startswith("#") or "=" not in s:
                continue
            k, v = s.split("=", 1)
            env.setdefault(k.strip(), v.strip().strip('"').strip("'"))
    return env


def ensure_table(conn: sqlite3.Connection) -> None:
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS pov_live_snapshots (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          twitch_user_id TEXT NOT NULL,
          user_login TEXT NOT NULL,
          user_name TEXT NOT NULL,
          stream_id TEXT NOT NULL,
          game_id TEXT NOT NULL,
          language TEXT,
          title TEXT,
          viewer_count INTEGER NOT NULL DEFAULT 0,
          stream_started_at_ms INTEGER NOT NULL,
          seen_at_ms INTEGER NOT NULL,
          UNIQUE (stream_id, twitch_user_id)
        )
        """
    )
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_pov_live_snapshots_window ON pov_live_snapshots (stream_started_at_ms, seen_at_ms)"
    )


def build_opener(proxy_url: str) -> urllib.request.OpenerDirector:
    if proxy_url:
        return urllib.request.build_opener(
            urllib.request.ProxyHandler({"http": proxy_url, "https": proxy_url})
        )
    return urllib.request.build_opener()


def read_json_gzip(opener: urllib.request.OpenerDirector, req: urllib.request.Request, timeout: int = 20) -> tuple[dict[str, Any], int]:
    with opener.open(req, timeout=timeout) as resp:
        raw = resp.read()
        wire_bytes = len(raw)
        if (resp.headers.get("Content-Encoding") or "").lower() == "gzip":
            raw = gzip.decompress(raw)
        return json.loads(raw.decode("utf-8")), wire_bytes


def get_token(opener: urllib.request.OpenerDirector, cid: str, csec: str) -> str:
    req = urllib.request.Request(
        "https://id.twitch.tv/oauth2/token",
        data=urllib.parse.urlencode(
            {"client_id": cid, "client_secret": csec, "grant_type": "client_credentials"}
        ).encode(),
        headers={"Accept-Encoding": "gzip"},
        method="POST",
    )
    data, _ = read_json_gzip(opener, req, timeout=15)
    return data["access_token"]


def snapshot_once(pages: int = 3, language: str | None = None, languages: str | None = None) -> int:
    env = load_env()
    cid = env.get("TWITCH_CLIENT_ID", "")
    csec = env.get("TWITCH_CLIENT_SECRET", "")
    proxy_url = os.environ.get("TWITCH_PROXY_URL", "").strip() or env.get("TWITCH_PROXY_URL", "").strip()
    if not cid or not csec:
        raise RuntimeError("Missing TWITCH_CLIENT_ID or TWITCH_CLIENT_SECRET in .env.local")

    opener = build_opener(proxy_url)
    token = get_token(opener, cid, csec)
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(DB_PATH))
    ensure_table(conn)

    now_ms = int(time.time() * 1000)
    seen_ids: set[str] = set()
    saved = 0
    total_wire_bytes = 0

    if languages:
        # "all" fetches the global top list; ISO codes fetch per-language top lists so small EU streamers are captured too
        buckets: list[str | None] = [
            None if tok.strip().lower() in ("", "all", "*") else tok.strip().lower()
            for tok in languages.split(",")
        ]
    else:
        buckets = [language]

    max_pages = max(1, min(10, pages))
    for lang in buckets:
        cursor: str | None = None
        bucket_pages = max_pages if lang is None else max(1, min(3, max_pages))
        for _ in range(bucket_pages):
            params: dict[str, Any] = {"game_id": VALORANT_GAME_ID, "first": 100}
            if lang:
                params["language"] = lang
            if cursor:
                params["after"] = cursor
            q = urllib.parse.urlencode(params)
            req = urllib.request.Request(
                f"https://api.twitch.tv/helix/streams?{q}",
                headers={
                    "Client-Id": cid,
                    "Authorization": f"Bearer {token}",
                    "Accept-Encoding": "gzip",
                },
            )
            page, wire_bytes = read_json_gzip(opener, req, timeout=20)
            total_wire_bytes += wire_bytes
            rows = page.get("data", [])
            if not rows:
                break

            for s in rows:
                uid = s.get("user_id", "")
                sid = s.get("id", "")
                dedup_key = f"{sid}:{uid}"
                if dedup_key in seen_ids:
                    continue
                seen_ids.add(dedup_key)

                started_iso = s.get("started_at", "")
                started_ms = (
                    int(datetime.fromisoformat(started_iso.replace("Z", "+00:00")).timestamp() * 1000)
                    if started_iso
                    else now_ms
                )
                conn.execute(
                    """
                    INSERT INTO pov_live_snapshots (
                      twitch_user_id, user_login, user_name, stream_id, game_id,
                      language, title, viewer_count, stream_started_at_ms, seen_at_ms
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(stream_id, twitch_user_id) DO UPDATE SET
                      viewer_count = excluded.viewer_count,
                      title = excluded.title,
                      seen_at_ms = excluded.seen_at_ms
                    """,
                    (
                        uid,
                        s.get("user_login", ""),
                        s.get("user_name", ""),
                        sid,
                        VALORANT_GAME_ID,
                        s.get("language"),
                        s.get("title"),
                        int(s.get("viewer_count") or 0),
                        started_ms,
                        now_ms,
                    ),
                )
                saved += 1

            cursor = (page.get("pagination") or {}).get("cursor")
            if not cursor:
                break

    conn.commit()
    total_rows = conn.execute("SELECT COUNT(*) FROM pov_live_snapshots").fetchone()[0]
    distinct_users = conn.execute("SELECT COUNT(DISTINCT twitch_user_id) FROM pov_live_snapshots").fetchone()[0]
    conn.close()
    stamp = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    kb = total_wire_bytes / 1024.0
    print(
        f"[{stamp}] Indexed {saved} unique live VALORANT streams "
        f"({kb:.1f} KB gzip; total rows: {total_rows}, distinct streamers: {distinct_users})"
    )
    return saved


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--pages", type=int, default=3, help="Pages of 100 live streams to fetch (1-10)")
    parser.add_argument("--language", default=None, help="Optional single ISO language filter (e.g. en, tr, de, fr)")
    parser.add_argument(
        "--languages",
        default=None,
        help="Comma-separated language buckets (e.g. all,en,de,fr,tr,es,it,ru,pl,pt,ar) for deeper small-streamer coverage",
    )
    args = parser.parse_args()
    snapshot_once(pages=args.pages, language=args.language, languages=args.languages)


if __name__ == "__main__":
    main()
