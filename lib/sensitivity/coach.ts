import crypto from "node:crypto";
import { generateCoachText } from "@/lib/ai/coach";
import {
  AIM_COACH_PROMPT_VERSION,
  aimCoachResponseSchema,
  aimCoachSystemPrompt,
  buildCoachPromptContext,
  verifyAndNormalizeCoachResponse,
  type StudioCoachBrief,
  type StudioCoachOutput,
} from "./coach-guardrails";

export async function runStudioCoach(brief: StudioCoachBrief): Promise<{
  output: StudioCoachOutput;
  model: string;
  promptVersion: string;
  inputHash: string;
}> {
  const userPrompt = buildCoachPromptContext(brief);
  const inputHash = crypto.createHash("sha256").update(userPrompt).digest("hex");

  const { text, model } = await generateCoachText({
    system: aimCoachSystemPrompt(),
    user: userPrompt,
    schema: aimCoachResponseSchema,
    accept: (candidate) => {
      try {
        verifyAndNormalizeCoachResponse(candidate, brief);
        return true;
      } catch {
        return false;
      }
    },
  });

  const output = verifyAndNormalizeCoachResponse(text, brief);
  return {
    output,
    model,
    promptVersion: AIM_COACH_PROMPT_VERSION,
    inputHash,
  };
}
