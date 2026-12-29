import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildTwitchVodUrl,
  buildVodDeepLink,
  computeSeekSeconds,
  extractTwitchLoginFromInput,
  msToClock,
  msToRoundClock,
  parseTwitchDurationToSeconds,
  parseVodTimestampToMs,
  parseVodUrl,
  secondsToTwitchParam,
} from "../lib/pov/timestamps.ts";
import {
  evaluateMatchKills,
  extractParticipantsFromRawMatch,
} from "../lib/pov/kill-filter.ts";
import {
  buildWallClockAnchor,
  computeKillWindowCoverage,
  computeSyncFromAnchors,
  computeVodCoverage,
  mapKillToVodTimestamp,
} from "../lib/pov/sync.ts";
import {
  selectVerificationEvents,
  summarizeCandidateVerification,
} from "../lib/pov/verification.ts";
import {
  agentPairMatches,
  matchAgentFingerprint,
  selectAdaptiveVerificationSignature,
} from "../lib/pov/agent-fingerprint.ts";
import type { PovParticipant, PovSyncAnchor } from "../lib/pov/types.ts";

describe("POV timestamps", () => {
  it("formats ms to HH:MM:SS and round clock", () => {
    assert.equal(msToClock((1 * 3600 + 24 * 60 + 35) * 1000), "01:24:35");
    assert.equal(msToClock(0), "00:00:00");
    assert.equal(msToClock(-5000), "00:00:00");
    assert.equal(msToRoundClock(75_000), "1:15");
  });

  it("converts seconds to Twitch parameter format", () => {
    assert.equal(secondsToTwitchParam(5070), "1h24m30s");
    assert.equal(secondsToTwitchParam(125), "2m5s");
    assert.equal(secondsToTwitchParam(42), "42s");
    assert.equal(secondsToTwitchParam(0), "0s");
  });

  it("parses Twitch durations accurately", () => {
    assert.equal(parseTwitchDurationToSeconds("3h12m45s"), 3 * 3600 + 12 * 60 + 45);
    assert.equal(parseTwitchDurationToSeconds("45m10s"), 45 * 60 + 10);
    assert.equal(parseTwitchDurationToSeconds("59s"), 59);
    assert.equal(parseTwitchDurationToSeconds(""), 0);
  });

  it("parses flexible VOD timestamp inputs", () => {
    assert.equal(parseVodTimestampToMs("01:24:35"), 5075 * 1000);
    assert.equal(parseVodTimestampToMs("24:35"), (24 * 60 + 35) * 1000);
    assert.equal(parseVodTimestampToMs("1h24m35s"), 5075 * 1000);
    assert.equal(parseVodTimestampToMs("90"), 90 * 1000);
    assert.equal(parseVodTimestampToMs("bad"), null);
    assert.equal(parseVodTimestampToMs("01:75:00"), null);
  });

  it("computes seek seconds with 5-second default lead-in and clamps at 0", () => {
    const killAtMs = (1 * 3600 + 24 * 60 + 35) * 1000;
    assert.equal(computeSeekSeconds(killAtMs), (1 * 3600 + 24 * 60 + 30));
    assert.equal(computeSeekSeconds(killAtMs, 10), (1 * 3600 + 24 * 60 + 25));
    assert.equal(computeSeekSeconds(3000, 5), 0);
    assert.equal(computeSeekSeconds(3000, 0), 3);
  });

  it("builds Twitch VOD deep-link URLs with t param", () => {
    assert.equal(
      buildTwitchVodUrl("https://www.twitch.tv/videos/123456789", 5070),
      "https://www.twitch.tv/videos/123456789?t=1h24m30s",
    );
  });

  it("extracts normalized Twitch logins from URLs and handles", () => {
    assert.equal(extractTwitchLoginFromInput("https://www.twitch.tv/TenZ"), "tenz");
    assert.equal(extractTwitchLoginFromInput("twitch.tv/Shroud/videos"), "shroud");
    assert.equal(extractTwitchLoginFromInput("@Kyedae"), "kyedae");
    assert.equal(extractTwitchLoginFromInput("TenZ_VAL"), "tenz_val");
    assert.equal(extractTwitchLoginFromInput("not valid login!"), null);
    assert.equal(extractTwitchLoginFromInput("https://youtube.com/@tenz"), null);
  });

  it("parses direct Twitch VOD and YouTube URLs without API keys", () => {
    const twitch = parseVodUrl("https://www.twitch.tv/videos/123456789?t=10m");
    assert.deepEqual(twitch, {
      provider: "twitch",
      vodId: "123456789",
      rawId: "123456789",
      canonicalUrl: "https://www.twitch.tv/videos/123456789",
    });

    const ytWatch = parseVodUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s");
    assert.deepEqual(ytWatch, {
      provider: "youtube",
      vodId: "yt:dQw4w9WgXcQ",
      rawId: "dQw4w9WgXcQ",
      canonicalUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    });

    const ytShort = parseVodUrl("https://youtu.be/dQw4w9WgXcQ");
    assert.equal(ytShort?.vodId, "yt:dQw4w9WgXcQ");

    const ytLive = parseVodUrl("https://www.youtube.com/live/dQw4w9WgXcQ");
    assert.equal(ytLive?.vodId, "yt:dQw4w9WgXcQ");

    assert.equal(parseVodUrl("https://example.com/video/123"), null);

    assert.equal(
      buildVodDeepLink("yt:dQw4w9WgXcQ", 5070),
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=5070s",
    );
    assert.equal(
      buildVodDeepLink("123456789", 5070),
      "https://www.twitch.tv/videos/123456789?t=1h24m30s",
    );
  });
});

describe("POV strict kill filter", () => {
  const matchId = "match-1";
  const myPuuid = "puuid-me";
  const participants: PovParticipant[] = [
    { matchId, puuid: myPuuid, riotName: "Twin", riotTag: "EU1", teamId: "Blue", isMe: true, isOpponent: false, agent: "Jett", agentId: null },
    { matchId, puuid: "puuid-mate", riotName: "Mate", riotTag: "EU1", teamId: "Blue", isMe: false, isOpponent: false, agent: "Sova", agentId: null },
    { matchId, puuid: "puuid-enemy-jett", riotName: "Twin", riotTag: "EU2", teamId: "Red", isMe: false, isOpponent: true, agent: "Jett", agentId: null },
    { matchId, puuid: "puuid-enemy-reyna", riotName: "EnemyReyna", riotTag: "EU2", teamId: "Red", isMe: false, isOpponent: true, agent: "Reyna", agentId: null },
  ];

  it("includes only my confirmed kills against opposing team players", () => {
    const rawKills = [
      // 1. I kill enemy Jett (same display name "Twin", different PUUID!) -> INCLUDE
      {
        round: 0,
        time_in_round_in_ms: 15_000,
        time_in_match_in_ms: 15_000,
        killer: { puuid: myPuuid, name: "Twin", tag: "EU1" },
        victim: { puuid: "puuid-enemy-jett", name: "Twin", tag: "EU2" },
        weapon: { name: "Vandal", type: "Weapon" },
      },
      // 2. I kill enemy Reyna with ultimate -> INCLUDE
      {
        round: 2,
        time_in_round_in_ms: 25_000,
        time_in_match_in_ms: 225_000,
        killer: { puuid: myPuuid },
        victim: { puuid: "puuid-enemy-reyna" },
        weapon: { name: "Blade Storm", type: "Ultimate" },
      },
      // 3. Teammate kills opponent -> EXCLUDE
      {
        round: 0,
        time_in_round_in_ms: 18_000,
        time_in_match_in_ms: 18_000,
        killer: { puuid: "puuid-mate" },
        victim: { puuid: "puuid-enemy-reyna" },
        weapon: { name: "Phantom", type: "Weapon" },
      },
      // 4. I kill teammate -> EXCLUDE
      {
        round: 1,
        time_in_round_in_ms: 10_000,
        time_in_match_in_ms: 110_000,
        killer: { puuid: myPuuid },
        victim: { puuid: "puuid-mate" },
        weapon: { name: "Classic", type: "Weapon" },
      },
      // 5. Self kill -> EXCLUDE
      {
        round: 1,
        time_in_round_in_ms: 12_000,
        time_in_match_in_ms: 112_000,
        killer: { puuid: myPuuid },
        victim: { puuid: myPuuid },
        weapon: { name: "Fall Damage", type: "Ability" },
      },
      // 6. Enemy kills me -> EXCLUDE
      {
        round: 1,
        time_in_round_in_ms: 20_000,
        time_in_match_in_ms: 120_000,
        killer: { puuid: "puuid-enemy-reyna" },
        victim: { puuid: myPuuid },
        weapon: { name: "Vandal", type: "Weapon" },
      },
      // 7. Enemy kills another enemy -> EXCLUDE
      {
        round: 3,
        time_in_round_in_ms: 30_000,
        time_in_match_in_ms: 330_000,
        killer: { puuid: "puuid-enemy-jett" },
        victim: { puuid: "puuid-enemy-reyna" },
        weapon: { name: "Sheriff", type: "Weapon" },
      },
      // 8. Missing victim PUUID -> UNCERTAIN
      {
        round: 4,
        time_in_round_in_ms: 10_000,
        time_in_match_in_ms: 410_000,
        killer: { puuid: myPuuid },
        victim: { name: "EnemyReyna" },
        weapon: { name: "Vandal", type: "Weapon" },
      },
      // 9. Duplicate of event #1 -> DEDUPLICATED
      {
        round: 0,
        time_in_round_in_ms: 15_000,
        time_in_match_in_ms: 15_000,
        killer: { puuid: myPuuid },
        victim: { puuid: "puuid-enemy-jett" },
        weapon: { name: "Vandal", type: "Weapon" },
      },
    ];

    const result = evaluateMatchKills({
      matchId,
      myPuuid,
      myTeamId: "Blue",
      participants,
      rawKills,
      now: 1000,
    });

    assert.equal(result.confirmed.length, 2);
    assert.equal(result.confirmed[0].victimPuuid, "puuid-enemy-jett");
    assert.equal(result.confirmed[0].victimRiotId, "Twin#EU2");
    assert.equal(result.confirmed[1].victimPuuid, "puuid-enemy-reyna");
    assert.equal(result.confirmed[1].isUltimateOrAbility, true);

    assert.equal(result.uncertain.length, 1);
    assert.equal(result.uncertain[0].validationReason, "missing_victim_identity");

    const reasons = result.excluded.map((e) => e.validationReason);
    assert.ok(reasons.includes("teammate_kill"));
    assert.ok(reasons.includes("team_kill"));
    assert.ok(reasons.includes("self_kill"));
    assert.ok(reasons.includes("player_death"));
    assert.ok(reasons.includes("opponent_vs_opponent"));
    assert.equal(result.excluded.length, 5);
  });

  it("extracts participants with accurate opponent flags", () => {
    const raw = {
      players: [
        { puuid: "p1", name: "Me", tag: "1", team_id: "Red", agent: { name: "Jett", id: "a1" } },
        { puuid: "p2", name: "Ally", tag: "2", team_id: "Red", agent: { name: "Omen" } },
        { puuid: "p3", name: "Foe", tag: "3", team_id: "Blue", agent: { name: "Reyna" } },
      ],
    };
    const { participants: extracted, myTeamId } = extractParticipantsFromRawMatch(raw, "m1", "p1");
    assert.equal(myTeamId, "Red");
    assert.equal(extracted.length, 3);
    assert.equal(extracted.find((p) => p.puuid === "p1")?.isMe, true);
    assert.equal(extracted.find((p) => p.puuid === "p2")?.isOpponent, false);
    assert.equal(extracted.find((p) => p.puuid === "p3")?.isOpponent, true);
  });
});

describe("POV VOD synchronization", () => {
  it("detects full, partial, and zero VOD coverage", () => {
    const matchStart = Date.UTC(2026, 0, 1, 20, 0, 0);
    const matchDuration = 40 * 60 * 1000;

    const full = computeVodCoverage({
      matchStartMs: matchStart,
      matchDurationMs: matchDuration,
      vodStartMs: matchStart - 30 * 60 * 1000,
      vodDurationSeconds: 180 * 60,
    });
    assert.equal(full.coverage, "full");
    assert.equal(full.streamStartedBeforeMatch, true);
    assert.equal(full.matchStartInVodMs, 30 * 60 * 1000);

    const partial = computeVodCoverage({
      matchStartMs: matchStart,
      matchDurationMs: matchDuration,
      vodStartMs: matchStart + 15 * 60 * 1000,
      vodDurationSeconds: 60 * 60,
    });
    assert.equal(partial.coverage, "partial");

    const none = computeVodCoverage({
      matchStartMs: matchStart,
      matchDurationMs: matchDuration,
      vodStartMs: matchStart + 120 * 60 * 1000,
      vodDurationSeconds: 60 * 60,
    });
    assert.equal(none.coverage, "none");
  });

  it("never marks wall-clock estimates as verified", () => {
    const matchStart = Date.UTC(2026, 0, 1, 20, 0, 0);
    const vodStart = matchStart - 60 * 60 * 1000;
    const coverage = computeVodCoverage({
      matchStartMs: matchStart,
      matchDurationMs: 40 * 60 * 1000,
      vodStartMs: vodStart,
      vodDurationSeconds: 180 * 60,
    });
    const wallAnchor = buildWallClockAnchor({
      matchVodLinkId: 1,
      matchStartMs: matchStart,
      vodStartMs: vodStart,
    });
    const sync = computeSyncFromAnchors([wallAnchor], coverage);
    assert.equal(sync.syncStatus, "estimated");
    assert.equal(sync.offsetMs, 60 * 60 * 1000);
    assert.equal(sync.verifiedAnchorCount, 0);
  });

  it("upgrades to verified with consistent manual anchors and flags divergence", () => {
    const consistent: PovSyncAnchor[] = [
      { matchVodLinkId: 1, anchorType: "manual", matchElapsedMs: 60_000, vodElapsedMs: 3_660_000, confidence: 1, source: "manual", notes: null, createdAt: 1 },
      { matchVodLinkId: 1, anchorType: "manual", matchElapsedMs: 1_260_000, vodElapsedMs: 4_860_500, confidence: 1, source: "manual", notes: null, createdAt: 2 },
    ];
    const verifiedSync = computeSyncFromAnchors(consistent);
    assert.equal(verifiedSync.syncStatus, "verified");
    assert.equal(verifiedSync.verifiedAnchorCount, 2);

    const divergent: PovSyncAnchor[] = [
      { matchVodLinkId: 1, anchorType: "manual", matchElapsedMs: 60_000, vodElapsedMs: 3_660_000, confidence: 1, source: "manual", notes: null, createdAt: 1 },
      { matchVodLinkId: 1, anchorType: "manual", matchElapsedMs: 660_000, vodElapsedMs: 4_290_000, confidence: 1, source: "manual", notes: null, createdAt: 2 },
    ];
    const approxSync = computeSyncFromAnchors(divergent);
    assert.equal(approxSync.syncStatus, "approximate");
    assert.ok((approxSync.residualMs ?? 0) > 3500);
  });

  it("maps a kill to 5 seconds prior and rejects out-of-bounds VOD timestamps", () => {
    const sync = {
      syncStatus: "verified" as const,
      syncConfidence: 0.95,
      offsetMs: 5_000_000,
      driftRate: 1,
      anchorCount: 2,
      verifiedAnchorCount: 2,
      residualMs: 200,
      syncMethod: "multi_anchor_verified",
      syncNotes: "ok",
    };
    const mapped = mapKillToVodTimestamp({
      kill: { roundNumber: 5, timeInMatchMs: 75_000, timeInRoundMs: 15_000 },
      sync,
      vodDurationSeconds: 10_000,
      leadInSeconds: 5,
    });
    assert.ok(mapped);
    assert.equal(mapped.vodTimestampMs, 5_075_000);
    assert.equal(mapped.seekTimestampSeconds, 5_070);
    assert.equal(mapped.confidenceLevel, "verified");

    // Kill without timeInMatchMs must be downgraded to approximate
    const approx = mapKillToVodTimestamp({
      kill: { roundNumber: 5, timeInMatchMs: null, timeInRoundMs: 15_000 },
      sync,
      vodDurationSeconds: 10_000,
      leadInSeconds: 5,
    });
    assert.ok(approx);
    assert.equal(approx.confidenceLevel, "approximate");

    // Beyond VOD duration -> null
    const outOfBounds = mapKillToVodTimestamp({
      kill: { roundNumber: 5, timeInMatchMs: 75_000, timeInRoundMs: 15_000 },
      sync,
      vodDurationSeconds: 4_000,
    });
    assert.equal(outOfBounds, null);
  });
});

describe("POV kill + death candidate verification", () => {
  it("selects up to 3 kills and 2 deaths prioritizing the candidate agent", () => {
    const selected = selectVerificationEvents({
      myPuuid: "me",
      myTeamId: "Red",
      candidateAgent: "Reyna",
      events: [
        { roundNumber: 1, timeInRoundMs: 10_000, timeInMatchMs: 10_000, killerPuuid: "me", killerTeamId: "Red", killerAgent: "Clove", victimPuuid: "e1", victimTeamId: "Blue", victimAgent: "Omen" },
        { roundNumber: 2, timeInRoundMs: 12_000, timeInMatchMs: 112_000, killerPuuid: "me", killerTeamId: "Red", killerAgent: "Clove", victimPuuid: "e2", victimTeamId: "Blue", victimAgent: "Reyna" },
        { roundNumber: 3, timeInRoundMs: 15_000, timeInMatchMs: 215_000, killerPuuid: "me", killerTeamId: "Red", killerAgent: "Clove", victimPuuid: "e3", victimTeamId: "Blue", victimAgent: "Sage" },
        { roundNumber: 4, timeInRoundMs: 18_000, timeInMatchMs: 318_000, killerPuuid: "me", killerTeamId: "Red", killerAgent: "Clove", victimPuuid: "e4", victimTeamId: "Blue", victimAgent: "Jett" },
        // Deaths (one by Omen, two by target agent Reyna)
        { roundNumber: 1, timeInRoundMs: 40_000, timeInMatchMs: 40_000, killerPuuid: "e1", killerTeamId: "Blue", killerAgent: "Omen", victimPuuid: "me", victimTeamId: "Red", victimAgent: "Clove" },
        { roundNumber: 3, timeInRoundMs: 35_000, timeInMatchMs: 235_000, killerPuuid: "e2", killerTeamId: "Blue", killerAgent: "Reyna", victimPuuid: "me", victimTeamId: "Red", victimAgent: "Clove" },
        { roundNumber: 5, timeInRoundMs: 25_000, timeInMatchMs: 425_000, killerPuuid: "e2", killerTeamId: "Blue", killerAgent: "Reyna", victimPuuid: "me", victimTeamId: "Red", victimAgent: "Clove" },
        // Teammate death -> must be ignored
        { roundNumber: 2, timeInRoundMs: 20_000, timeInMatchMs: 120_000, killerPuuid: "e2", killerTeamId: "Blue", killerAgent: "Reyna", victimPuuid: "ally", victimTeamId: "Red", victimAgent: "Jett" },
      ],
    });

    assert.equal(selected.kills.length, 3);
    assert.equal(selected.kills[0].victimAgent, "reyna"); // target agent prioritized first
    assert.equal(selected.deaths.length, 2);
    assert.equal(selected.deaths[0].killerAgent, "reyna");
    assert.equal(selected.deaths[1].killerAgent, "reyna");
  });

  it("verifies when kill + death match, ignores unreadable, and rejects contradictions", () => {
    const kEv = { role: "my_kill" as const, roundNumber: 2, timeInRoundMs: 12_000, timeInMatchMs: 112_000, killerPuuid: "me", killerAgent: "clove", victimPuuid: "e2", victimAgent: "reyna", priority: "target_agent" as const };
    const dEv = { role: "my_death" as const, roundNumber: 3, timeInRoundMs: 35_000, timeInMatchMs: 235_000, killerPuuid: "e2", killerAgent: "reyna", victimPuuid: "me", victimAgent: "clove", priority: "target_agent" as const };

    const verified = summarizeCandidateVerification([
      { event: kEv, outcome: "match" },
      { event: dEv, outcome: "match" },
      { event: kEv, outcome: "unreadable", reason: "occluded by graph" },
    ]);
    assert.equal(verified.verdict, "verified");
    assert.equal(verified.killMatches, 1);
    assert.equal(verified.deathMatches, 1);
    assert.equal(verified.contradictions, 0);
    assert.equal(verified.unreadable, 1);

    const rejected = summarizeCandidateVerification([
      { event: kEv, outcome: "contradiction", reason: "different map/mode" },
      { event: dEv, outcome: "unreadable" },
    ]);
    assert.equal(rejected.verdict, "rejected");

    const inconclusive = summarizeCandidateVerification([
      { event: kEv, outcome: "unreadable" },
      { event: dEv, outcome: "unreadable" },
    ]);
    assert.equal(inconclusive.verdict, "insufficient_evidence");
  });
});

describe("POV pure agent-fingerprint matcher (zero Riot IDs)", () => {
  it("matches strictly by killer/victim agent pairs and consistent relative Δt", () => {
    const signature = [
      { role: "my_kill" as const, killerAgent: "clove", victimAgent: "omen", roundNumber: 1, timeInRoundMs: 12_000, timeInMatchMs: 12_000 },
      { role: "my_kill" as const, killerAgent: "clove", victimAgent: "hush", roundNumber: 2, timeInRoundMs: 15_000, timeInMatchMs: 115_000 },
      { role: "my_death" as const, killerAgent: "hush", victimAgent: "clove", roundNumber: 3, timeInRoundMs: 22_000, timeInMatchMs: 222_000 },
    ];

    assert.equal(
      agentPairMatches(signature[0], { killerAgent: "clove", victimAgent: "omen", vodTimestampMs: 3_012_000, confidence: 0.9, readable: true, occluded: false }),
      true,
    );
    assert.equal(
      agentPairMatches(signature[0], { killerAgent: "clove", victimAgent: "omen", vodTimestampMs: 3_012_000, confidence: 0.2, readable: false, occluded: true }),
      false,
    );

    const verified = matchAgentFingerprint({
      signature,
      observedByEventIndex: [
        [{ killerAgent: "clove", victimAgent: "omen", vodTimestampMs: 3_012_000, confidence: 0.88, readable: true, occluded: false }],
        [{ killerAgent: "unknown", victimAgent: "unknown", vodTimestampMs: 3_115_000, confidence: 0.25, readable: false, occluded: true }],
        [{ killerAgent: "hush", victimAgent: "clove", vodTimestampMs: 3_223_000, confidence: 0.86, readable: true, occluded: false }],
      ],
    });
    assert.equal(verified.verdict, "verified");
    assert.equal(verified.killMatches, 1);
    assert.equal(verified.deathMatches, 1);
    assert.equal(verified.unreadable, 1);
    assert.equal(verified.relativeDriftMs, 1000);

    // Reject if relative Δt between events diverges beyond tolerance (wrong match)
    const drifted = matchAgentFingerprint({
      signature,
      observedByEventIndex: [
        [{ killerAgent: "clove", victimAgent: "omen", vodTimestampMs: 3_012_000, confidence: 0.88, readable: true, occluded: false }],
        [],
        [{ killerAgent: "hush", victimAgent: "clove", vodTimestampMs: 3_500_000, confidence: 0.86, readable: true, occluded: false }],
      ],
      maxDeltaDriftMs: 12_000,
    });
    assert.equal(drifted.verdict, "rejected");
  });
});

describe("POV kill-window overlap (short clipped VODs like waterfallvlrt)", () => {
  it("accepts a short 14m58s VOD covering a 29m Abyss match's R7-R8 kills and builds adaptive signature", () => {
    const matchStartMs = Date.parse("2026-12-24T02:26:08.808Z");
    const matchDurationMs = 29 * 60 * 1000;
    const vodStartMs = Date.parse("2026-12-24T02:25:06Z");
    const vodDurationSeconds = 14 * 60 + 58; // 898s (shorter than 29m match!)

    const events = [
      { role: "my_death" as const, killerAgent: "neon", victimAgent: "hush", roundNumber: 6, timeInRoundMs: 12_000, timeInMatchMs: 458_400 },
      { role: "my_kill" as const, killerAgent: "hush", victimAgent: "clove", roundNumber: 7, timeInRoundMs: 10_000, timeInMatchMs: 550_800 },
      { role: "my_kill" as const, killerAgent: "hush", victimAgent: "chamber", roundNumber: 7, timeInRoundMs: 11_000, timeInMatchMs: 551_800 },
      { role: "my_kill" as const, killerAgent: "hush", victimAgent: "jett", roundNumber: 7, timeInRoundMs: 12_300, timeInMatchMs: 553_100 },
      { role: "my_kill" as const, killerAgent: "hush", victimAgent: "neon", roundNumber: 8, timeInRoundMs: 10_000, timeInMatchMs: 613_900 },
      // Late kill AFTER the short VOD ended (should NOT be counted or demanded)
      { role: "my_kill" as const, killerAgent: "hush", victimAgent: "sova", roundNumber: 20, timeInRoundMs: 25_000, timeInMatchMs: 1_550_000 },
    ];

    const kw = computeKillWindowCoverage({
      matchStartMs,
      matchDurationMs,
      vodStartMs,
      vodDurationSeconds,
      events,
    });
    assert.equal(kw.hasOverlap, true);
    assert.equal(kw.coverage, "partial");
    assert.equal(kw.killsCovered, 4);
    assert.equal(kw.deathsCovered, 1);

    const adaptive = selectAdaptiveVerificationSignature({
      matchStartMs,
      vodStartMs,
      vodDurationSeconds,
      events,
      maxKills: 3,
      maxDeaths: 2,
    });
    assert.equal(adaptive.kills.length, 3);
    assert.equal(adaptive.deaths.length, 1);
    assert.ok(adaptive.kills.every((k) => k.roundNumber <= 8));

    // Tiny 2-minute clip covering zero kills & zero deaths -> rejected
    const miss = computeKillWindowCoverage({
      matchStartMs,
      matchDurationMs,
      vodStartMs: matchStartMs + 60 * 60 * 1000,
      vodDurationSeconds: 120,
      events,
    });
    assert.equal(miss.hasOverlap, false);
    assert.equal(miss.coverage, "none");
  });
});
