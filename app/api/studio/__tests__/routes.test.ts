import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { NextRequest } from "next/server";
import { closeDb, getDb } from "@/lib/db";
import { OWNER_COOKIE_NAME } from "@/lib/sensitivity/owner";
import * as profileRoute from "../profile/route";
import * as sensitivityRoute from "../sensitivity/route";
import * as sessionsRoute from "../sessions/route";
import * as summaryRoute from "../summary/route";

let tmpDir = "";
let dbFile = "";
let originalDbPath: string | undefined;

const validHardware = {
  mouseModel: "GPX2",
  mouseDpi: 800,
  pollingRateHz: 1000,
  mousepadWidthCm: 49,
  mousepadHeightCm: 42,
  usableWidthCm: 42,
  gripStyle: "claw",
  aimingStyle: "hybrid",
} as const;

function makeRequest(
  url: string,
  options?: { method?: string; body?: unknown; cookie?: string },
): NextRequest {
  const headers = new Headers();
  if (options?.body !== undefined) {
    headers.set("content-type", "application/json");
  }
  if (options?.cookie) {
    headers.set("cookie", options.cookie);
  }
  return new NextRequest(url, {
    method: options?.method ?? "GET",
    headers,
    body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
}

function cookieHeaderFrom(response: Response): string {
  const raw = response.headers.get("set-cookie") ?? "";
  const pair = raw.split(";")[0]?.trim();
  assert.ok(pair.startsWith(`${OWNER_COOKIE_NAME}=`), `missing owner cookie in: ${raw}`);
  return pair;
}

before(() => {
  originalDbPath = process.env.COACH_DB_PATH;
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "valorant-studio-api-test-"));
  dbFile = path.join(tmpDir, "studio-test.db");
  process.env.COACH_DB_PATH = dbFile;
});

after(() => {
  closeDb();
  if (originalDbPath === undefined) {
    delete process.env.COACH_DB_PATH;
  } else {
    process.env.COACH_DB_PATH = originalDbPath;
  }
  if (tmpDir && fs.existsSync(tmpDir)) {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("profile creation is atomic when initialSensitivity is invalid", async () => {
  const badRes = await profileRoute.POST(
    makeRequest("http://localhost:3000/api/studio/profile", {
      method: "POST",
      body: {
        displayLabel: "Should Rollback",
        hardware: validHardware,
        initialSensitivity: { valorantSensitivity: -1 },
      },
    }),
  );
  assert.equal(badRes.status, 400);
  assert.equal(badRes.headers.get("set-cookie"), null);

  // Confirm no orphaned row was persisted in SQLite
  const db = getDb();
  const hasTable = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='aim_player_profiles'")
    .get();
  if (hasTable) {
    const count = db.prepare("SELECT COUNT(*) as c FROM aim_player_profiles").get() as { c: number };
    assert.equal(count.c, 0);
  }

  // Invalid hardware also rejected cleanly
  const badHw = await profileRoute.POST(
    makeRequest("http://localhost:3000/api/studio/profile", {
      method: "POST",
      body: {
        displayLabel: "Bad HW",
        hardware: { ...validHardware, usableWidthCm: 99 },
      },
    }),
  );
  assert.equal(badHw.status, 400);
});

test("full Studio API lifecycle, owner isolation, and relationship validation", async () => {
  // Unauthenticated GET returns empty list and never exposes data
  const noCookieRes = await profileRoute.GET(
    makeRequest("http://localhost:3000/api/studio/profile"),
  );
  assert.equal(noCookieRes.status, 200);
  assert.deepEqual((await noCookieRes.json()).profiles, []);

  // Owner A creates profile with initial sensitivity (cookie issued, hash NOT leaked)
  const createARes = await profileRoute.POST(
    makeRequest("http://localhost:3000/api/studio/profile", {
      method: "POST",
      body: {
        displayLabel: "Owner A Setup",
        hardware: validHardware,
        initialSensitivity: { valorantSensitivity: 0.35, scopedMultiplier: 1.0, note: "Baseline" },
      },
    }),
  );
  assert.equal(createARes.status, 201);
  const cookieA = cookieHeaderFrom(createARes);
  const rawTokenA = cookieA.split("=")[1];
  const bodyA = await createARes.json();
  const profileAId = bodyA.profile.id as string;
  const cfgA1Id = bodyA.activeSensitivity.id as string;
  assert.equal("ownerKeyHash" in bodyA.profile, false);
  assert.equal(JSON.stringify(bodyA).includes(rawTokenA), false);

  // Owner A adds a second sensitivity config (not planned in session later)
  const cfgA2Res = await sensitivityRoute.POST(
    makeRequest("http://localhost:3000/api/studio/sensitivity", {
      method: "POST",
      cookie: cookieA,
      body: {
        profileId: profileAId,
        valorantSensitivity: 0.4,
        note: "Alternate test sens",
        setActive: false,
      },
    }),
  );
  assert.equal(cfgA2Res.status, 201);
  const cfgA2Id = (await cfgA2Res.json()).config.id as string;

  // Owner B creates separate profile
  const createBRes = await profileRoute.POST(
    makeRequest("http://localhost:3000/api/studio/profile", {
      method: "POST",
      body: {
        displayLabel: "Owner B Setup",
        hardware: validHardware,
        initialSensitivity: { valorantSensitivity: 0.28 },
      },
    }),
  );
  assert.equal(createBRes.status, 201);
  const cookieB = cookieHeaderFrom(createBRes);
  const bodyB = await createBRes.json();
  const profileBId = bodyB.profile.id as string;
  const cfgBId = bodyB.activeSensitivity.id as string;

  // Owner B creates a session strictly under profile B (for cross-profile sessionId test)
  const sessBRes = await sessionsRoute.POST(
    makeRequest("http://localhost:3000/api/studio/sessions", {
      method: "POST",
      cookie: cookieB,
      body: {
        action: "create_session",
        profileId: profileBId,
        protocol: "baseline",
        sensitivityConfigIds: [cfgBId],
        scenarioIds: ["flick_med"],
      },
    }),
  );
  assert.equal(sessBRes.status, 201);
  const sessionBId = (await sessBRes.json()).session.id as string;

  // Cross-owner access blocked across all routes
  assert.equal(
    (
      await profileRoute.PATCH(
        makeRequest("http://localhost:3000/api/studio/profile", {
          method: "PATCH",
          cookie: cookieB,
          body: { profileId: profileAId, displayLabel: "Hijack" },
        }),
      )
    ).status,
    404,
  );
  assert.equal(
    (
      await sensitivityRoute.GET(
        makeRequest(`http://localhost:3000/api/studio/sensitivity?profileId=${profileAId}`, {
          cookie: cookieB,
        }),
      )
    ).status,
    404,
  );
  assert.equal(
    (
      await sessionsRoute.GET(
        makeRequest(`http://localhost:3000/api/studio/sessions?profileId=${profileAId}`, {
          cookie: cookieB,
        }),
      )
    ).status,
    404,
  );
  assert.equal(
    (
      await summaryRoute.GET(
        makeRequest(`http://localhost:3000/api/studio/summary?profileId=${profileAId}`, {
          cookie: cookieB,
        }),
      )
    ).status,
    404,
  );
  assert.equal(
    (
      await summaryRoute.GET(
        makeRequest(`http://localhost:3000/api/studio/summary?profileId=${profileAId}`),
      )
    ).status,
    404,
  );

  // Summary with foreign/unknown sensitivityConfigId rejected
  assert.equal(
    (
      await summaryRoute.GET(
        makeRequest(
          `http://localhost:3000/api/studio/summary?profileId=${profileAId}&sensitivityConfigId=${cfgBId}`,
          { cookie: cookieA },
        ),
      )
    ).status,
    404,
  );

  // Owner A creates a baseline session strictly for cfgA1 and scenario flick_med
  const sessRes = await sessionsRoute.POST(
    makeRequest("http://localhost:3000/api/studio/sessions", {
      method: "POST",
      cookie: cookieA,
      body: {
        action: "create_session",
        profileId: profileAId,
        protocol: "baseline",
        sensitivityConfigIds: [cfgA1Id],
        scenarioIds: ["flick_med"],
      },
    }),
  );
  assert.equal(sessRes.status, 201);
  const sessionAId = (await sessRes.json()).session.id as string;

  const validTelemetry = {
    initialAngularDistanceDeg: 15,
    movementAmplitudeDeg: 15,
    targetRangeM: 18,
    targetAngularSizeDeg: 2,
    targetRadiusDeg: 1,
    durationMs: 320,
    hitConfirmed: true,
    initialStrokeEndMs: 200,
    initialStrokeSignedErrorDeg: 1.4,
    totalPathDeg: 18,
    microCorrectionCount: 1,
    stoppingSpeedDegPerSec: 12,
  };

  // Config not planned in session rejected
  assert.equal(
    (
      await sessionsRoute.POST(
        makeRequest("http://localhost:3000/api/studio/sessions", {
          method: "POST",
          cookie: cookieA,
          body: {
            action: "record_trial",
            profileId: profileAId,
            sessionId: sessionAId,
            sensitivityConfigId: cfgA2Id,
            scenarioId: "flick_med",
            mode: "flick",
            engagementType: "medium_range",
            blockIndex: 0,
            trialIndex: 0,
            telemetry: validTelemetry,
          },
        }),
      )
    ).status,
    400,
  );

  // Scenario not planned in session rejected
  assert.equal(
    (
      await sessionsRoute.POST(
        makeRequest("http://localhost:3000/api/studio/sessions", {
          method: "POST",
          cookie: cookieA,
          body: {
            action: "record_trial",
            profileId: profileAId,
            sessionId: sessionAId,
            sensitivityConfigId: cfgA1Id,
            scenarioId: "unplanned_scenario",
            mode: "flick",
            engagementType: "medium_range",
            blockIndex: 0,
            trialIndex: 0,
            telemetry: validTelemetry,
          },
        }),
      )
    ).status,
    400,
  );

  // Missing target range / distanceBand rejected (never inferred from movement amplitude)
  assert.equal(
    (
      await sessionsRoute.POST(
        makeRequest("http://localhost:3000/api/studio/sessions", {
          method: "POST",
          cookie: cookieA,
          body: {
            action: "record_trial",
            profileId: profileAId,
            sessionId: sessionAId,
            sensitivityConfigId: cfgA1Id,
            scenarioId: "flick_med",
            mode: "flick",
            blockIndex: 0,
            trialIndex: 0,
            telemetry: { ...validTelemetry, targetRangeM: null },
          },
        }),
      )
    ).status,
    400,
  );

  // Negative trialIndex rejected
  assert.equal(
    (
      await sessionsRoute.POST(
        makeRequest("http://localhost:3000/api/studio/sessions", {
          method: "POST",
          cookie: cookieA,
          body: {
            action: "record_trial",
            profileId: profileAId,
            sessionId: sessionAId,
            sensitivityConfigId: cfgA1Id,
            scenarioId: "flick_med",
            mode: "flick",
            blockIndex: 0,
            trialIndex: -1,
            telemetry: validTelemetry,
          },
        }),
      )
    ).status,
    400,
  );

  // Valid trial recorded
  const trialRes = await sessionsRoute.POST(
    makeRequest("http://localhost:3000/api/studio/sessions", {
      method: "POST",
      cookie: cookieA,
      body: {
        action: "record_trial",
        profileId: profileAId,
        sessionId: sessionAId,
        sensitivityConfigId: cfgA1Id,
        scenarioId: "flick_med",
        mode: "flick",
        engagementType: "medium_range",
        blockIndex: 0,
        trialIndex: 0,
        telemetry: validTelemetry,
      },
    }),
  );
  assert.equal(trialRes.status, 201);

  // Cross-profile subjective report references rejected (config AND session)
  const crossSubRes = await sessionsRoute.POST(
    makeRequest("http://localhost:3000/api/studio/sessions", {
      method: "POST",
      cookie: cookieA,
      body: {
        action: "record_subjective",
        profileId: profileAId,
        sensitivityConfigId: cfgBId,
        phase: "post_block",
        comfort: 5,
      },
    }),
  );
  assert.equal(crossSubRes.status, 400);

  const crossSessionSubRes = await sessionsRoute.POST(
    makeRequest("http://localhost:3000/api/studio/sessions", {
      method: "POST",
      cookie: cookieA,
      body: {
        action: "record_subjective",
        profileId: profileAId,
        sessionId: sessionBId,
        phase: "post_block",
        comfort: 5,
      },
    }),
  );
  assert.equal(crossSessionSubRes.status, 404);

  // Inconsistent session + config subjective report rejected
  const mismatchSubRes = await sessionsRoute.POST(
    makeRequest("http://localhost:3000/api/studio/sessions", {
      method: "POST",
      cookie: cookieA,
      body: {
        action: "record_subjective",
        profileId: profileAId,
        sessionId: sessionAId,
        sensitivityConfigId: cfgA2Id,
        phase: "post_block",
        comfort: 5,
      },
    }),
  );
  assert.equal(mismatchSubRes.status, 400);

  // Valid subjective check-in succeeds
  const validSubRes = await sessionsRoute.POST(
    makeRequest("http://localhost:3000/api/studio/sessions", {
      method: "POST",
      cookie: cookieA,
      body: {
        action: "record_subjective",
        profileId: profileAId,
        sessionId: sessionAId,
        sensitivityConfigId: cfgA1Id,
        phase: "post_block",
        comfort: 6,
        confidence: 4,
        fatigue: 2,
        familiarity: 7,
        notes: "Steady baseline.",
      },
    }),
  );
  assert.equal(validSubRes.status, 201);

  // Complete session
  const completeRes = await sessionsRoute.POST(
    makeRequest("http://localhost:3000/api/studio/sessions", {
      method: "POST",
      cookie: cookieA,
      body: { action: "complete_session", profileId: profileAId, sessionId: sessionAId },
    }),
  );
  assert.equal(completeRes.status, 200);
  assert.equal((await completeRes.json()).session.status, "completed");

  // Trial submission on completed session rejected
  assert.equal(
    (
      await sessionsRoute.POST(
        makeRequest("http://localhost:3000/api/studio/sessions", {
          method: "POST",
          cookie: cookieA,
          body: {
            action: "record_trial",
            profileId: profileAId,
            sessionId: sessionAId,
            sensitivityConfigId: cfgA1Id,
            scenarioId: "flick_med",
            mode: "flick",
            blockIndex: 0,
            trialIndex: 1,
            telemetry: validTelemetry,
          },
        }),
      )
    ).status,
    400,
  );

  // Summary returns multi-dimensional metrics and safely blocks TUNE
  const sumRes = await summaryRoute.GET(
    makeRequest(`http://localhost:3000/api/studio/summary?profileId=${profileAId}`, {
      cookie: cookieA,
    }),
  );
  assert.equal(sumRes.status, 200);
  const sum = await sumRes.json();
  assert.equal(sum.summaries.length, 1);
  assert.equal(sum.evidenceGates.allowedOutcomes.includes("TUNE"), false);
  assert.equal(sum.evidenceGates.gateChecks.hasMatchedComparison, false);
  assert.equal(sum.latestSubjective.comfort, 6);
  assert.equal(sum.latestSubjective.familiarity, 7);
});
