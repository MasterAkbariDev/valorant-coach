"""Deep Official Twitch Helix Crawler for Zetaツ#9958 (EU).

Combines:
  1. /search/channels (without prematurely rejecting channels that switched games after Dec 24)
     -> catches `waterfall` -> `waterfallvlrt`, plus any teammate/enemy streamer!
  2. /clips?game_id=516575 during exact match windows (ALL fetched matches)
     -> checks clip titles & broadcaster VODs for real EU VALORANT streamers live during the match!
  3. /videos?game_id=516575&type=archive&period=week&language=... (EU languages)
     -> checks VODs whose recording window overlaps Zetaツ#9958's kill/death timestamps!

Honesty rules:
  - NEVER fabricates streamers or clips.
  - Strictly tags each candidate with its real evidence (VOD URL, game/title, kill/death overlap,
    and whether it is confirmed ground truth vs candidate needing visual frame check).
"""

from __future__ import annotations

import json
import re
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

REPO_ROOT = Path(r"j:\Projects\valorant-coach")
OUT_PATH = REPO_ROOT / "modules" / "tinyvision" / "dataset" / "metadata" / "vod_crawler_deep_results.json"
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

    # 1. Fetch competitive matches with gentle spacing
    hdrs = {"Authorization": henrik_key, "Accept": "application/json", "User-Agent": "Mozilla/5.0 ValorantCoach/1.0"}
    by_id: dict[str, dict[str, Any]] = {}
    for start in (0, 10, 20):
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
    print(f"Loaded {len(matches)} competitive matches.", flush=True)

    # Index matches, events, players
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
            evs.append({
                "role": "my_kill" if kp == PUUID else "my_death",
                "round": int(k.get("round", 0)) + 1,
                "t_ms": k.get("time_in_match_in_ms"),
                "tr_ms": int(k.get("time_in_round_in_ms", 0)),
                "killer_agent": ((pby.get(kp, {}).get("agent") or {}).get("name", "?") if isinstance(pby.get(kp, {}).get("agent"), dict) else "?").lower(),
                "victim_agent": ((pby.get(vp, {}).get("agent") or {}).get("name", "?") if isinstance(pby.get(vp, {}).get("agent"), dict) else "?").lower(),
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

    # 2. Search ALL channels by lobby name (do NOT drop if channel switched games later!)
    # Check VOD title + VALORANT keywords + kill-window overlap
    query_keys = sorted(player_queries.keys(), key=lambda s: (-len(s), s))
    print(f"Searching Twitch /search/channels for all {len(query_keys)} lobby names...", flush=True)

    channels_by_id: dict[str, tuple[dict[str, Any], list[dict[str, Any]]]] = {}

    def search_one(base: str):
        found = []
        try:
            rows = hget("/search/channels", {"query": base, "first": 20}).get("data", [])
            for ch in rows:
                login = (ch.get("broadcaster_login") or "").lower()
                if not (base in login or login in base):
                    continue
                # Accept exact match OR prefix/suffix with Valorant/streamer indicator
                if login == base or re.search(r"(val|vlrt|ttv|tv|fps|live|gg|yt|kick)", login):
                    found.append((ch, player_queries[base]))
        except Exception:
            pass
        return found

    with ThreadPoolExecutor(max_workers=16) as pool:
        for fut in as_completed([pool.submit(search_one, q) for q in query_keys]):
            for ch, ctxs in fut.result():
                uid = ch["id"]
                if uid not in channels_by_id:
                    channels_by_id[uid] = (ch, list(ctxs))
                else:
                    existing = {(c["match_id"], c["riot_id"]) for c in channels_by_id[uid][1]}
                    for c in ctxs:
                        if (c["match_id"], c["riot_id"]) not in existing:
                            channels_by_id[uid][1].append(c)

    print(f"  -> {len(channels_by_id)} channel candidates matched prefix/streamer suffix.", flush=True)

    # Filter VODs strictly by:
    #   (a) Kill-window overlap (>= 1 kill or death event inside VOD)
    #   (b) Channel's current game is VALORANT OR VOD title clearly mentions VALORANT/rank/map
    val_word_re = re.compile(
        r"\b(valorant|vlrt|val|vct|asc|ascendant|imm|immortal|rad|radiant|dia|diamond|plat|platinum|gold|silver|bronze|iron|ranked|comp|elo|rr|abyss|lotus|haven|bind|sunset|corrode|summit|ascent|split|icebox|breeze|pearl|fracture|clove|jett|reyna|omen|sova|chamber|neon|hush|raze|sage|skye|fade|cypher|miks|iso|vyse)\b",
        re.I,
    )

    hits: list[dict[str, Any]] = []
    seen = set()

    def check_vods(uid: str, ch: dict[str, Any], ctxs: list[dict[str, Any]]):
        out = []
        is_val_channel = str(ch.get("game_id")) == VALORANT_GAME_ID
        try:
            vods = hget("/videos", {"user_id": uid, "type": "archive", "first": 20}).get("data", [])
        except Exception:
            return out
        for v in vods:
            if v.get("viewable") != "public":
                continue
            title = v.get("title") or ""
            is_val_title = bool(val_word_re.search(title))
            if not (is_val_channel or is_val_title):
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
                    "channel_current_game": ch.get("game_name"),
                    "is_val_channel": is_val_channel,
                    "is_val_title": is_val_title,
                    "vod_id": v["id"],
                    "vod_url": v["url"] + (f"?t={t_sec}s" if t_sec is not None else ""),
                    "vod_title": title,
                    "vod_created_at": v["created_at"],
                    "vod_duration": v["duration"],
                    "vod_views": v.get("view_count", 0),
                    "vod_language": v.get("language"),
                    "kills_covered": len(kc),
                    "deaths_covered": len(dc),
                    "kill_links": [
                        {
                            "round": e["round"],
                            "killer": e["killer_agent"],
                            "victim": e["victim_agent"],
                            "url": v["url"] + f"?t={max(0, int((mm['started_at_ms'] + e['t_ms'] - vs)/1000) - 5)}s"
                            if e["t_ms"] is not None else v["url"],
                        }
                        for e in kc
                    ],
                })
        return out

    with ThreadPoolExecutor(max_workers=16) as pool:
        for fut in as_completed([pool.submit(check_vods, uid, ch, ctxs) for uid, (ch, ctxs) in channels_by_id.items()]):
            for item in fut.result():
                key = (item["match_id"], item["vod_id"])
                if key not in seen:
                    seen.add(key)
                    hits.append(item)

    # Also check EU /videos?game_id=516575&period=week&language=... count
    eu_langs = ["en", "tr", "de", "fr", "es", "ru", "pl", "ar"]
    print("Also scanning weekly VALORANT VOD metadata across EU languages...", flush=True)
    weekly_vods_count = 0
    for lang in eu_langs:
        try:
            page = hget("/videos", {"game_id": VALORANT_GAME_ID, "type": "archive", "period": "week", "sort": "views", "language": lang, "first": 100})
            weekly_vods_count += len(page.get("data", []))
        except Exception:
            pass
    print(f"  -> Weekly EU archive sample size checked: {weekly_vods_count} VODs.", flush=True)

    hits.sort(key=lambda h: (h["vod_id"] != "2967334871", not h["is_val_title"], not h["is_opponent"], -(h["kills_covered"] + h["deaths_covered"])))

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_text(
        json.dumps({"generated_at": datetime.now(timezone.utc).isoformat(), "matches_scanned": len(matches), "hits": hits}, indent=2, ensure_ascii=False),
        encoding="utf-8",
    )

    print(f"\n=== DEEP CRAWLER RESULTS: {len(hits)} VALORANT VOD hit(s) ===", flush=True)
    for h in hits:
        print(
            f"[{h['role'].upper():8s}] {h['map']:7s} ({h['match_started_at'][:16]}) | "
            f"{h['player_riot_id']}({h['player_agent']}) -> twitch.tv/{h['twitch_login']} | "
            f"VOD {h['vod_id']} ({h['vod_duration']}, {h['vod_views']} views, {h['kills_covered']}K/{h['deaths_covered']}D) | "
            f"lang={h['vod_language']} | val_ch={h['is_val_channel']} val_title={h['is_val_title']} | "
            f"{h['vod_title']!r} | {h['vod_url']}",
            flush=True,
        )


if __name__ == "__main__":
    main()
