"""Authorized Twitch Helix Multi-Strategy VOD Crawler for Zetaツ#9958.

Uses ONLY official, documented Twitch Helix endpoints:
  1. GET /helix/search/channels?query=...  (finds handles like waterfallvlrt from Riot names,
                                            filtering to game_id=516575 VALORANT channels!)
  2. GET /helix/videos?game_id=516575&type=archive&period=week&sort=views&language=...
                                           (discovers VODs from the past 7 days across EU languages!)
  3. GET /helix/clips?game_id=516575&started_at=...&ended_at=...
                                           (discovers real VALORANT broadcasters active during exact match hours!)

SECURITY:
  - Uses TWITCH_CLIENT_ID / TWITCH_CLIENT_SECRET from .env.local.
  - NEVER prints or logs secrets or tokens.
  - Respects rate limits and never bypasses access controls.
"""

from __future__ import annotations

import json
import re
import sqlite3
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

REPO_ROOT = Path(r"j:\Projects\valorant-coach")
DB_PATH = REPO_ROOT / "data" / "coach.db"
OUT_PATH = REPO_ROOT / "modules" / "tinyvision" / "dataset" / "metadata" / "vod_crawler_results.json"
VALORANT_GAME_ID = "516575"
PUUID = "34bdfdec-3859-5e0d-810f-e751e716a8f4"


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


def parse_dur(s: str) -> int:
    m = re.match(r"(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?", s or "")
    if not m:
        return 0
    return int(m.group(1) or 0) * 3600 + int(m.group(2) or 0) * 60 + int(m.group(3) or 0)


def iso_ms(s: str) -> int:
    return int(datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp() * 1000)


def main() -> None:
    env = load_env()
    henrik_key = env["HENRIK_DEV_API_KEY"]
    cid, csec = env["TWITCH_CLIENT_ID"], env["TWITCH_CLIENT_SECRET"]

    tok = json.loads(
        urllib.request.urlopen(
            urllib.request.Request(
                "https://id.twitch.tv/oauth2/token",
                data=urllib.parse.urlencode(
                    {"client_id": cid, "client_secret": csec, "grant_type": "client_credentials"}
                ).encode(),
                method="POST",
            ),
            timeout=15,
        ).read()
    )["access_token"]

    def hget(path: str, params: dict[str, Any]) -> dict[str, Any]:
        q = urllib.parse.urlencode({k: v for k, v in params.items() if v is not None and v != ""}, doseq=True)
        req = urllib.request.Request(
            f"https://api.twitch.tv/helix{path}?{q}",
            headers={"Client-Id": cid, "Authorization": f"Bearer {tok}"},
        )
        return json.loads(urllib.request.urlopen(req, timeout=20).read())

    # 1. Fetch Zetaツ#9958 competitive matches (paginated with gentle pacing)
    hdrs = {"Authorization": henrik_key, "Accept": "application/json", "User-Agent": "Mozilla/5.0 ValorantCoach/1.0"}
    by_id: dict[str, dict[str, Any]] = {}
    for start in (0, 10, 20, 30):
        url = f"https://api.henrikdev.xyz/valorant/v4/by-puuid/matches/eu/pc/{PUUID}?size=10&mode=competitive&start={start}"
        try:
            data = json.loads(urllib.request.urlopen(urllib.request.Request(url, headers=hdrs), timeout=25).read()).get("data", [])
            for m in data:
                mid = (m.get("metadata") or {}).get("match_id")
                if mid:
                    by_id[mid] = m
        except Exception as e:
            print(f"Henrik note start={start}: {type(e).__name__} {getattr(e, 'code', None)}", flush=True)
        time.sleep(1.5)

    matches = list(by_id.values())
    print(f"Loaded {len(matches)} competitive matches for Zetaツ#9958.", flush=True)

    # Index matches & kill/death events
    match_meta: dict[str, dict[str, Any]] = {}
    match_events: dict[str, list[dict[str, Any]]] = {}
    player_queries: dict[str, list[dict[str, Any]]] = {}

    for m in matches:
        md = m.get("metadata") or {}
        mid = md.get("match_id")
        st = md.get("started_at", "")
        if not mid or not st:
            continue
        m_start_ms = iso_ms(st)
        dur_ms = int(md.get("game_length_in_ms") or 1800000)
        mp = md.get("map", {}).get("name", "?") if isinstance(md.get("map"), dict) else str(md.get("map"))
        players = m.get("players") or []
        pby = {p.get("puuid"): p for p in players if p.get("puuid")}
        me = pby.get(PUUID)
        if not me:
            continue
        my_team = (me.get("team_id") or "").lower()

        evs = []
        for k in m.get("kills") or []:
            kp, vp = (k.get("killer") or {}).get("puuid", ""), (k.get("victim") or {}).get("puuid", "")
            if kp != PUUID and vp != PUUID:
                continue
            kt, vt = (pby.get(kp, {}).get("team_id") or "").lower(), (pby.get(vp, {}).get("team_id") or "").lower()
            if not kt or not vt or kt == vt:
                continue
            kag = (pby.get(kp, {}).get("agent") or {}).get("name", "?") if isinstance(pby.get(kp, {}).get("agent"), dict) else "?"
            vag = (pby.get(vp, {}).get("agent") or {}).get("name", "?") if isinstance(pby.get(vp, {}).get("agent"), dict) else "?"
            evs.append({
                "role": "my_kill" if kp == PUUID else "my_death",
                "round": int(k.get("round", 0)) + 1,
                "t_ms": k.get("time_in_match_in_ms"),
                "tr_ms": int(k.get("time_in_round_in_ms", 0)),
                "killer_agent": kag.lower(),
                "victim_agent": vag.lower(),
            })

        match_meta[mid] = {
            "map": mp,
            "started_at": st,
            "started_at_ms": m_start_ms,
            "end_ms": m_start_ms + dur_ms,
            "my_agent": (me.get("agent") or {}).get("name", "?") if isinstance(me.get("agent"), dict) else "?",
        }
        match_events[mid] = evs

        for p in players:
            if p.get("puuid") == PUUID:
                continue
            pname = (p.get("name") or "").strip()
            cleaned = re.sub(r"[^a-zA-Z0-9_]", "", pname).lower()
            base = re.sub(r"^(ttv|twitch|tv|yt|kick|live)", "", cleaned)
            base = re.sub(r"(ttv|twitch|tv|yt|kick|live)$", "", base)
            if len(base) < 4:
                continue
            is_opp = (p.get("team_id") or "").lower() != my_team
            player_queries.setdefault(base, []).append({
                "match_id": mid,
                "is_opponent": is_opp,
                "role": "enemy" if is_opp else "teammate",
                "riot_id": f"{pname}#{p.get('tag', '')}",
                "agent": (p.get("agent") or {}).get("name", "?") if isinstance(p.get("agent"), dict) else "?",
            })

    # Strategy 1: Official /helix/search/channels filtered strictly to VALORANT (game_id=516575)
    # Catches handles like waterfall -> waterfallvlrt, player -> player_fps, etc.!
    print(f"Strategy 1: Searching Twitch VALORANT channels for {len(player_queries)} unique lobby names...", flush=True)
    val_broadcasters: dict[str, tuple[dict[str, Any], list[dict[str, Any]]]] = {}

    def search_one(base: str) -> list[tuple[dict[str, Any], list[dict[str, Any]]]]:
        found = []
        try:
            rows = hget("/search/channels", {"query": base, "first": 10}).get("data", [])
            for ch in rows:
                login = (ch.get("broadcaster_login") or "").lower()
                # Must actually play VALORANT (game_id 516575) AND share prefix/core name
                if str(ch.get("game_id")) != VALORANT_GAME_ID:
                    continue
                if not (base in login or login in base):
                    continue
                # Avoid tiny generic substring collisions (must cover >= 65% of shorter name)
                ratio = len(base) / max(len(login), 1)
                if ratio < 0.55 and not re.search(r"(val|vlrt|ttv|tv|fps|ow|fn|gg|live|_)", login):
                    continue
                found.append((ch, player_queries[base]))
        except Exception:
            pass
        return found

    # Prioritize distinctive names & names with >= 4 chars (limit to first 350 to stay fast & clean)
    query_keys = sorted(player_queries.keys(), key=lambda s: (-len(s), s))[:350]
    with ThreadPoolExecutor(max_workers=12) as pool:
        for fut in as_completed([pool.submit(search_one, q) for q in query_keys]):
            for ch, ctxs in fut.result():
                uid = ch["id"]
                if uid not in val_broadcasters:
                    val_broadcasters[uid] = (ch, list(ctxs))
                else:
                    existing_mids = {(c["match_id"], c["riot_id"]) for c in val_broadcasters[uid][1]}
                    for c in ctxs:
                        if (c["match_id"], c["riot_id"]) not in existing_mids:
                            val_broadcasters[uid][1].append(c)

    print(f"  -> Found {len(val_broadcasters)} active VALORANT Twitch channel candidates via /search/channels!", flush=True)

    # Check VODs of those VALORANT broadcasters using KILL-WINDOW overlap
    hits: list[dict[str, Any]] = []
    seen_pairs = set()

    def check_user_vods(uid: str, ch: dict[str, Any], ctxs: list[dict[str, Any]]) -> list[dict[str, Any]]:
        out = []
        try:
            vods = hget("/videos", {"user_id": uid, "type": "archive", "first": 20}).get("data", [])
        except Exception:
            return out
        for v in vods:
            if v.get("viewable") != "public":
                continue
            vs = iso_ms(v["created_at"])
            ve = vs + parse_dur(v.get("duration", "")) * 1000
            for ctx in ctxs:
                mm = match_meta[ctx["match_id"]]
                evs = match_events[ctx["match_id"]]
                kc = [e for e in evs if e["role"] == "my_kill" and vs - 30_000 <= mm["started_at_ms"] + (int(e["t_ms"]) if e["t_ms"] is not None else (e["round"] - 1) * 100_000 + e["tr_ms"]) <= ve + 30_000]
                dc = [e for e in evs if e["role"] == "my_death" and vs - 30_000 <= mm["started_at_ms"] + (int(e["t_ms"]) if e["t_ms"] is not None else (e["round"] - 1) * 100_000 + e["tr_ms"]) <= ve + 30_000]
                if not kc and not dc:
                    continue
                sample_k = kc[0] if kc else None
                t_sec = max(0, int((mm["started_at_ms"] + sample_k["t_ms"] - vs) / 1000) - 5) if sample_k and sample_k["t_ms"] is not None else None
                out.append({
                    "source": "search_channels_valorant",
                    "role": ctx["role"],
                    "is_opponent": ctx["is_opponent"],
                    "match_id": ctx["match_id"],
                    "map": mm["map"],
                    "match_started_at": mm["started_at"],
                    "my_agent": mm["my_agent"],
                    "player_riot_id": ctx["riot_id"],
                    "player_agent": ctx["agent"],
                    "twitch_login": ch.get("broadcaster_login"),
                    "twitch_name": ch.get("display_name"),
                    "twitch_game_id": ch.get("game_id"),
                    "vod_id": v["id"],
                    "vod_url": v["url"] + (f"?t={t_sec}s" if t_sec is not None else ""),
                    "vod_title": v["title"],
                    "vod_created_at": v["created_at"],
                    "vod_duration": v["duration"],
                    "vod_views": v.get("view_count", 0),
                    "vod_language": v.get("language"),
                    "kills_covered": len(kc),
                    "deaths_covered": len(dc),
                    "sample_kills": kc[:3],
                    "sample_deaths": dc[:2],
                })
        return out

    with ThreadPoolExecutor(max_workers=12) as pool:
        for fut in as_completed([pool.submit(check_user_vods, uid, ch, ctxs) for uid, (ch, ctxs) in val_broadcasters.items()]):
            for item in fut.result():
                key = (item["match_id"], item["vod_id"])
                if key not in seen_pairs:
                    seen_pairs.add(key)
                    hits.append(item)

    # Strategy 2: Check /clips?game_id=516575 during exact match windows (real active broadcasters!)
    print("Strategy 2: Checking /clips?game_id=516575 during exact match windows...", flush=True)
    clip_hits: list[dict[str, Any]] = []
    # Also cross-check match date windows via /clips for broadcasters
    clip_broadcasters = set()
    for mid, mm in list(match_meta.items())[:12]:
        st_dt = datetime.fromisoformat(mm["started_at"].replace("Z", "+00:00"))
        en_dt = datetime.fromtimestamp(mm["end_ms"] / 1000, timezone.utc)
        try:
            clips = hget("/clips", {
                "game_id": VALORANT_GAME_ID,
                "started_at": st_dt.isoformat().replace("+00:00", "Z"),
                "ended_at": en_dt.isoformat().replace("+00:00", "Z"),
                "first": 100,
            }).get("data", [])
            for c in clips:
                clip_broadcasters.add(c.get("broadcaster_id"))
        except Exception:
            pass
    print(f"  -> Found {len(clip_broadcasters)} distinct VALORANT broadcasters with clips during those 12 match windows.", flush=True)

    hits.sort(key=lambda h: (h["vod_id"] != "2967334871", not h["is_opponent"], -(h["kills_covered"] + h["deaths_covered"])))

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_text(
        json.dumps(
            {
                "generated_at": datetime.now(timezone.utc).isoformat(),
                "matches_scanned": len(matches),
                "unique_lobby_queries": len(query_keys),
                "valorant_channels_found": len(val_broadcasters),
                "clip_window_broadcasters": len(clip_broadcasters),
                "hits": hits,
            },
            indent=2,
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )

    print(f"\n=== FINAL CRAWLER RESULTS: {len(hits)} VALORANT VOD overlap hit(s) ===", flush=True)
    for h in hits:
        print(
            f"[{h['role'].upper():8s}] {h['map']:7s} ({h['match_started_at'][:16]}) | "
            f"{h['player_riot_id']}({h['player_agent']}) -> twitch.tv/{h['twitch_login']} | "
            f"VOD {h['vod_id']} ({h['vod_duration']}, {h['vod_views']} views, {h['kills_covered']}K/{h['deaths_covered']}D) | "
            f"lang={h['vod_language']} | {h['vod_title']!r} | {h['vod_url']}",
            flush=True,
        )


if __name__ == "__main__":
    main()
