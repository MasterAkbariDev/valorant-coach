# AI Coach Design — Aim Adaptation Studio

## 1. Role & Reuse

The Aim Adaptation Studio AI Coach is an **interpretation and experiment-planning layer** sitting on top of deterministic measurements. It reuses the existing provider router in `lib/ai/coach.ts` (`generateCoachText`), which tries:

1. Gemini (`GEMINI_API_KEY` / key rotation, structured `responseSchema`)
2. Groq
3. Cerebras
4. OpenRouter
5. Mistral
6. Gemini Lite fallback

Do **not** duplicate provider logic or bypass `lib/ai/coach.ts`. Add a dedicated system prompt and JSON schema (analogous to `rankedCoachSystem` and `matchReviewSchema` in `lib/gemini/prompts.ts`) inside `lib/sensitivity/` when the coach wiring phase begins.

## 2. Responsibilities

1. Interpret multi-dimensional objective metrics without collapsing them into a single score.
2. Remember prior sessions, open hypotheses, and previous recommendations via structured history summaries passed in the prompt context.
3. Highlight **tensions between subjective reports and objective telemetry** (e.g., player reports "felt slow/sluggish" while flick duration decreased and undershoot stayed flat; or "felt great" while stopping precision degraded).
4. Ask up to 2–3 targeted follow-up questions when missing context blocks a decision (e.g., desk height/posture change, grip slip, sleep/fatigue).
5. Propose the **next most informative experiment** (not just "play more DM").
6. Recommend `TRAIN`, `TUNE`, `ADAPT`, or `HOLD` **with explicit uncertainty**, citing exact metric dimensions and evidence IDs.
7. Explain *why* alternative outcomes were rejected (e.g., "Not recommending `TUNE` yet because familiarity is 2/7 and only 1 exposure exists").

## 3. Hard Guardrails

- **Never invent measurements.** Every cited number must exist in the deterministic input brief.
- **Never override failed evidence gates.** If the deterministic engine flags `insufficient_evidence` or `fatigue_confounded`, the coach cannot force `TUNE` as final advice (server-side validation rejects or downgrades invalid outcomes to `HOLD`).
- **Never diagnose psychology.** Do not claim anxiety, tilt disorder, confidence traits, or ADHD from telemetry.
- **Never claim causation from HenrikDev match stats.** Phrase match stats strictly as contextual observations ("over the 6 matches since your shift, HS% moved from 21% to 24%, which is within normal variance and does not prove causation").
- **Never hide trade-offs.** If close-range tracking improved while long-range stopping precision worsened, state both explicitly.
- **Always express uncertainty** (`low` | `moderate` | `high` confidence) and list what evidence would change the recommendation.

## 4. Planned Structured Output Schema

```json
{
  "outcome": "TRAIN | TUNE | ADAPT | HOLD",
  "confidence": "low | moderate | high",
  "summary": "2-3 sentences addressing the central question directly.",
  "rationale": "Evidence-grounded explanation citing specific scenario cells and metrics.",
  "rejectedAlternatives": [
    { "outcome": "TUNE", "reason": "Why this option is not justified yet." }
  ],
  "subjectiveObjectiveTensions": [
    { "description": "Conflict between self-report and telemetry.", "implication": "What to verify next." }
  ],
  "evidenceRefs": ["session:uuid", "trial-cell:flick:close"],
  "uncertaintyFactors": ["Only 1 exposure on current sensitivity", "Fatigue self-reported 6/7"],
  "targetedQuestions": ["Optional clarifying question for player"],
  "nextExperiment": {
    "protocol": "baseline | controlled_comparison | adaptation_tracking | retention_check | validation",
    "focus": "Exact scenario cells and controls to run next",
    "expectedInformationGain": "What ambiguity this experiment resolves"
  },
  "actionItems": [
    { "type": "technique_drill | sensitivity_step | adaptation_exposure | rest_hold", "instruction": "..." }
  ]
}
```

## 5. Server-Side Verification Pipeline (Planned)

1. Build compact deterministic brief from SQLite (`aim_*` tables + optional HenrikDev summary).
2. Run deterministic evidence gates and conflict detector first.
3. Call `generateCoachText({ system, user, schema, accept })`.
4. Parse and validate structured output against schema + guardrails:
   - Outcome allowed by evidence gate?
   - All `evidenceRefs` present in input brief?
   - Required uncertainty fields populated?
5. Persist immutable AI observation in `aim_observations` (`model`, `prompt_version`, `input_hash`, `raw_response_json`, `parsed_json`) and recommendation in `aim_recommendations`.
