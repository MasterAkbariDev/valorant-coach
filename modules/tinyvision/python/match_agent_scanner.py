"""Pure Agent-Fingerprint Match-to-Twitch-VOD Candidate Scanner.

- NEVER guesses Twitch usernames from Riot IDs.
- Uses ONLY:
    1) Match time window (started_at .. started_at + duration)
    2) Pure agent-only event signature (3 kills + 2 deaths: killer_agent -> victim_agent + Δt)
    3) Public VALORANT archive VODs from Twitch Helix API (game_id=516575)
"""

from __future__ import annotations

import json
import re
import sqlite3
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

REPO_ROOT = Path(r"j:\Projects\valorant-coach")
OUT_DIR = REPO_ROOT / "modules" / "tinyvision" / "dataset" / "metadata"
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


def parse_dur(s: str) -> int:
    m = re.match(r"(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?", s or "")
    if not m:
        return 0
    return int(m.group(1) or 0) * 3600 + int(m.group(2) or 0) * 60 + int(m.group(3) or 0)


def get_twitch_token(cid: str, csec: str) -> str:
    req = urllib.request.Request(
        "https://id.twitch.tv/oauth2/token",
        data=urllib.parse.urlencode(
            {"client_id": cid, "client_secret": csec, "grant_type": "client_credentials"}
        ).encode(),
        method="POST",
    )
    return json.loads(urllib.request.urlopen(req, timeout=15).read())["access_token"]


def helix_get(cid: str, token: str, path: str, params: dict[str, Any]) -> dict[str, Any]:
    q = urllib.parse.urlencode({k: v for k, v in params.items() if v is not None and v != ""})
    req = urllib.request.Request(
        f"https://api.twitch.tv/helix{path}?{q}",
        headers={"Client-Id": cid, "Authorization": f"Bearer {token}"},
    )
    return json.loads(urllib.request.urlopen(req, timeout=20).read())


def build_agent_signature(raw_match: dict[str, Any], my_puuid: str) -> dict[str, Any]:
    """Extract pure agent-only signature: up to 3 kills + 2 deaths (NO Riot IDs)."""
    players = {p.get("puuid"): p for p in raw_match.get("players", []) if p.get("puuid")}
    me = players.get(my_puuid, {})
    my_team = (me.get("team_id") or "").lower()

    def agent_of(puuid: str) -> str:
        p = players.get(puuid, {})
        ag = p.get("agent")
        if isinstance(ag, dict):
            return (ag.get("name") or "unknown").lower()
        return str(ag or "unknown").lower()

    all_events: list[dict[str, Any]] = []
    kills: list[dict[str, Any]] = []
    deaths: list[dict[str, Any]] = []
    for k in raw_match.get("kills", []):
        kp = (k.get("killer") or {}).get("puuid", "")
        vp = (k.get("victim") or {}).get("puuid", "")
        if not kp or not vp:
            continue
        kt = (players.get(kp, {}).get("team_id") or "").lower()
        vt = (players.get(vp, {}).get("team_id") or "").lower()
        if not kt or not vt or kt == vt:
            continue
        ev = {
            "killer_agent": agent_of(kp),
            "victim_agent": agent_of(vp),
            "round": int(k.get("round", 0)) + 1,
            "time_in_round_ms": int(k.get("time_in_round_in_ms", 0)),
            "time_in_match_ms": k.get("time_in_match_in_ms"),
        }
        if kp == my_puuid and vt != my_team:
            item = {**ev, "role": "my_kill"}
            kills.append(item)
            all_events.append(item)
        elif vp == my_puuid and kt != my_team:
            item = {**ev, "role": "my_death"}
            deaths.append(item)
            all_events.append(item)

    return {
        "kills": kills[:3],
        "deaths": deaths[:2],
        "all_events": all_events,
        "total_signature_events": len(kills[:3]) + len(deaths[:2]),
    }


def kill_window_overlap(
    m_start_ms: int,
    vod_start_ms: int,
    vod_dur_sec: int,
    all_events: list[dict[str, Any]],
    padding_ms: int = 30_000,
) -> dict[str, Any]:
    """Accept full VODs OR short clipped videos covering >= 1 kill event."""
    win_start = vod_start_ms - padding_ms
    win_end = vod_start_ms + max(0, vod_dur_sec * 1000) + padding_ms
    covered_kills = []
    covered_deaths = []
    for ev in all_events:
        tm = ev.get("time_in_match_ms")
        elapsed_ms = int(tm) if tm is not None and tm >= 0 else max(0, (ev["round"] - 1) * 100_000 + ev["time_in_round_ms"])
        utc_ms = m_start_ms + elapsed_ms
        if win_start <= utc_ms <= win_end:
            if ev["role"] == "my_kill":
                covered_kills.append(ev)
            else:
                covered_deaths.append(ev)
    return {
        "has_overlap": len(covered_kills) > 0,
        "kills_covered": len(covered_kills),
        "deaths_covered": len(covered_deaths),
        "relevance_score": len(covered_kills) * 1.5 + len(covered_deaths) * 1.0 + (2.0 if covered_kills and covered_deaths else 0.0),
        "sample_kills": covered_kills[:3],
        "sample_deaths": covered_deaths[:2],
    }


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    env = load_env()
    henrik_key = env["HENRIK_DEV_API_KEY"]
    cid, csec = env["TWITCH_CLIENT_ID"], env["TWITCH_CLIENT_SECRET"]

    puuid = "34bdfdec-3859-5e0d-810f-e751e716a8f4"
    hdrs = {"Authorization": henrik_key, "Accept": "application/json", "User-Agent": "Mozilla/5.0 ValorantCoach/1.0"}
    m_url = f"https://api.henrikdev.xyz/valorant/v4/by-puuid/matches/eu/pc/{puuid}?size=5&mode=competitive"
    matches = json.loads(urllib.request.urlopen(urllib.request.Request(m_url, headers=hdrs), timeout=25).read()).get("data", [])
    if not matches:
        print("No competitive matches returned.")
        return

    token = get_twitch_token(cid, csec)

    # Pull recent public VALORANT archive VODs sorted by time (NO Riot ID filtering!)
    all_vods: list[dict[str, Any]] = []
    cursor = None
    for _ in range(5):  # up to 500 recent VALORANT archive VODs
        params: dict[str, Any] = {
            "game_id": VALORANT_GAME_ID,
            "type": "archive",
            "sort": "time",
            "first": 100,
        }
        if cursor:
            params["after"] = cursor
        page = helix_get(cid, token, "/videos", params)
        all_vods.extend(page.get("data", []))
        cursor = (page.get("pagination") or {}).get("cursor")
        if not cursor:
            break

    print(f"Pulled {len(all_vods)} recent public VALORANT archive VODs (NO Riot IDs used).")

    results = []
    for m in matches[:3]:
        md = m.get("metadata", {})
        mid = md.get("match_id")
        map_name = md.get("map", {}).get("name", "Unknown") if isinstance(md.get("map"), dict) else str(md.get("map", "Unknown"))
        started = md.get("started_at", "")
        m_start = int(datetime.fromisoformat(started.replace("Z", "+00:00")).timestamp() * 1000)
        m_end = m_start + int(md.get("game_length_in_ms") or 1800000)
        sig = build_agent_signature(m, puuid)

        overlapping_vods = []
        for v in all_vods:
            if v.get("viewable") != "public":
                continue
            v_start = int(datetime.fromisoformat(v["created_at"].replace("Z", "+00:00")).timestamp() * 1000)
            v_dur_sec = parse_dur(v.get("duration", ""))
            kw = kill_window_overlap(m_start, v_start, v_dur_sec, sig["all_events"])
            if kw["has_overlap"]:
                overlapping_vods.append(
                    {
                        "vod_id": v["id"],
                        "channel_login": v.get("user_login"),
                        "channel_name": v.get("user_name"),
                        "language": v.get("language"),
                        "title": v.get("title"),
                        "url": v.get("url"),
                        "created_at": v.get("created_at"),
                        "duration": v.get("duration"),
                        "approx_match_start_sec": round((m_start - v_start) / 1000.0, 1),
                        "kills_covered": kw["kills_covered"],
                        "deaths_covered": kw["deaths_covered"],
                        "relevance_score": kw["relevance_score"],
                        "adaptive_signature": {
                            "kills": kw["sample_kills"],
                            "deaths": kw["sample_deaths"],
                        },
                    }
                )
        overlapping_vods.sort(key=lambda item: item["relevance_score"], reverse=True)

        print(f"Match {map_name} ({started}): {len(sig['all_events'])} total kill/death events | {len(overlapping_vods)} kill-window VALORANT VODs (including short clips)")
        results.append(
            {
                "match_id": mid,
                "map": map_name,
                "started_at": started,
                "agent_signature": {
                    "kills": sig["kills"],
                    "deaths": sig["deaths"],
                    "total_signature_events": sig["total_signature_events"],
                },
                "kill_window_vod_count": len(overlapping_vods),
                "candidate_vods": overlapping_vods[:25],
            }
        )

    out_path = OUT_DIR / "agent_fingerprint_candidates.json"
    out_path.write_text(
        json.dumps({"generated_at": datetime.now(timezone.utc).isoformat(), "mode": "kill_window_overlap", "matches": results}, indent=2),
        encoding="utf-8",
    )
    print(f"Saved pure agent-fingerprint candidate pool -> {out_path}")


if __name__ == "__main__":
    main()
