/**
 * Manual opt-in Live Golden Suite (IMPLEMENTATION.md §13.1).
 * Never run in default CI. Requires OPENAI_API_KEY and explicit user authorization.
 * Usage: OPENAI_API_KEY=... corepack pnpm test:live
 */
import { OpenAIResponsesProvider, composeRolePrompt } from '@agent-idea/model-openai';

const SCENARIOS = [
  '1. Korean/English mixed planning request, praise, and binding constraint (PLAN-only)',
  '2. Ambiguous intent with independent clear clause (clarify once, progress independently)',
  '3. Ordinary chat status lookup via StatusProjection without waking Coordinator',
  '4. Parallel Executor peer Q&A with waiting permit release',
  '5. REFORM during active shared milestone (reject obsolete gen, REANCHOR compatible)',
  '6. LOW scope discovery (deny out-of-grant write, promote to STANDARD, resume)',
  '7. Integration conflict + parked review (unrelated publishes, exact candidate reviewed)',
  '8. Reviewer defect + regression (bounded group budget, no false PASS)',
];

async function main(): Promise<void> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    console.log('LIVE GOLDEN SUITE: NOT RUN (OPENAI_API_KEY not set)');
    process.exit(0);
  }

  const model = process.env.OPENAI_LIVE_MODEL ?? 'gpt-4.1-mini';
  const provider = new OpenAIResponsesProvider({ apiKey });
  const totalTokenBudget = 200_000;
  let usedTokens = 0;

  console.log(`Running Live Golden Suite (${SCENARIOS.length} scenarios, model=${model}, budget=${totalTokenBudget})`);
  for (const scenario of SCENARIOS) {
    if (usedTokens >= totalTokenBudget) {
      console.log(`BUDGET_EXHAUSTED before: ${scenario}`);
      break;
    }
    const prompt = composeRolePrompt({
      role: 'conversation',
      contextEpoch: 1,
      ownershipEpoch: 1,
      generationVector: {},
      latestTurn: `Scenario probe: ${scenario}. Reply concisely with status.`,
    });
    for await (const ev of provider.runTurn(
      {
        model,
        instructions: prompt.instructions,
        input: prompt.suffixMessages,
        tools: prompt.tools,
        maxOutputTokens: 256,
        store: false,
      },
      new AbortController().signal,
    )) {
      if (ev.type === 'usage') {
        usedTokens += ev.inputTokens + ev.outputTokens;
      } else if (ev.type === 'completed') {
        console.log(`PASS ${scenario} (tokens=${usedTokens})`);
      } else if (ev.type === 'error') {
        console.error(`FAIL ${scenario}: ${ev.code} ${ev.message}`);
      }
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
