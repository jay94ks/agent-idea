import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { composeRolePrompt, OpenAIResponsesProvider, type ModelTurnRequest } from '@agent-idea/model-openai';
import { BackendIpcHandler } from '../../apps/backend/src/ipc-server.js';
import { diceIndex, diceMean, TurnDice } from '../../apps/backend/src/dice.js';
import { intakeEvidence } from '../../apps/backend/src/live-evidence.js';

const table = { decision: '첫 이동', faces: ['race', 'trade', 'wild'] };

describe('Delegated choice', () => {
  it('accepts numerical face labels from the fourth audit while keeping identifiers and controls restricted', () => {
    const pick = vi.fn(() => 1);
    const dice = new TurnDice(pick);
    const pending = { decision: 'reaudit4-extra-fixed-radius-reference', drawId: 'executor-a2',
      faces: ['reference at x=1', 'reference at x=1.25', 'reference at x=0.8'] };
    for (const invalid of [{ ...pending, drawId: '../escape' }, { ...pending, faces: ['a', 'x\n=1'] },
      { ...pending, faces: ['a', 'https://example.org'] }, { ...pending, faces: ['a', 'x'.repeat(49)] }]) {
      expect(() => dice.roll(invalid)).toThrow('DICE_INVALID_TABLE');
    }
    expect(dice.roll(pending)).toMatchObject({ face: 2, choice: 'reference at x=1.25', replay: false });
    expect(dice.roll(pending).replay).toBe(true);
    expect(pick).toHaveBeenCalledTimes(1);
  });

  it('recommends luck in system instructions only when that role can actually roll', () => {
    const skill = { id: 'skill.dice', name: 'dice', description: 'test', skillMdPath: 'SKILL.md', revision: '1' };
    const method = { id: 'methodology.dice', title: 'Dice', description: '', scope: 'global',
      tags: [], recommendedRoles: [], entryPath: 'METHODOLOGY.md', revision: '1' };
    for (const role of ['conversation', 'coordinator', 'executor', 'reviewer', 'reporter'] as const) {
      for (const grant of ['both', 'skill', 'method', 'none']) {
        const prompt = composeRolePrompt({ role, contextEpoch: 1, generationVector: {}, ownershipEpoch: 1,
          latestTurn: 'Try again', availableSkills: ['both', 'skill'].includes(grant) ? [skill] : [],
          availableMethodologies: ['both', 'method'].includes(grant) ? [method] : [] });
        const allowed = ['both', 'skill'].includes(grant) && !['reviewer', 'reporter'].includes(role);
        expect(prompt.instructions.includes('try trusting your luck (운빨)')).toBe(allowed);
        expect(prompt.instructions.includes('dice.roll anytime')).toBe(allowed);
        expect(prompt.tools.filter(t => t.name === 'dice.roll')).toHaveLength(allowed ? 1 : 0);
      }
    }
  });

  it('reproduces the unsigned little-endian matrix mean and one-based faces', () => {
    // Independently evaluated as sum(rows) * sum(even columns + 2^32 * odd columns) / 512.
    const ascending = Buffer.from(Array.from({ length: 32 }, (_, i) => i));
    const original = Buffer.from(ascending);
    expect(diceMean(Buffer.alloc(32))).toBe(62720766391511n);
    expect(diceMean(Buffer.alloc(32, 255))).toBe(193627695389334n);
    expect(diceMean(ascending)).toBe(70130943936437n);
    expect(diceIndex(20, ascending) + 1).toBe(18);
    expect(diceIndex(6, Buffer.alloc(32, 255)) + 1).toBe(1);
    expect(new TurnDice(n => diceIndex(n, ascending)).roll(table)).toMatchObject({ face: 3, choice: 'wild' });
    expect(ascending).toEqual(original);
    expect(() => diceMean(Buffer.alloc(31))).toThrow('DICE_INVALID_SAMPLE');
    expect(() => diceMean(Buffer.alloc(33))).toThrow('DICE_INVALID_SAMPLE');
  });

  it('commits a face once and rejects table changes and malformed inputs without rolling', () => {
    const pick = vi.fn(() => 2);
    const dice = new TurnDice(pick);
    for (const bad of [{}, { ...table, faces: ['one'] }, { ...table, faces: Array(21).fill('weight') },
      { ...table, decision: '../escape' }, { ...table, face: 2 }]) {
      expect(() => dice.roll(bad)).toThrow('DICE_INVALID_TABLE');
    }
    expect(dice.roll(table)).toMatchObject({ face: 3, choice: 'wild', replay: false });
    expect(() => dice.roll({ ...table, faces: [...table.faces].reverse() })).toThrow('DICE_TABLE_CHANGED');
    for (let i = 0; i < 20; i++) expect(dice.roll({ ...table, decision: 'step' + i }).replay).toBe(false);
    const next = { ...table, drawId: 'another' };
    pick.mockReturnValueOnce(0);
    expect(dice.roll(next)).toMatchObject({ drawId: 'another', face: 1, replay: false });
    expect(dice.roll(next)).toMatchObject({ face: 1, replay: true });
    expect(dice.roll(table)).toMatchObject({ face: 3, replay: true });
    expect(pick).toHaveBeenCalledTimes(22);
    expect(JSON.parse(dice.context()[0]!.content.split('\n')[1]!)).toHaveLength(12);
  });

  it('returns the real local roll after automatic compaction and hides the tool on revocation', async () => {
    const root = mkdtempSync(join(tmpdir(), 'dice-live-'));
    const targetDir = mkdtempSync(join(tmpdir(), 'dice-folder-'));
    const projectId = 'dice-project';
    const handler = new BackendIpcHandler(root);
    const backend = handler as unknown as { credentials: {openai:string|null}; runLiveRoleSession(p:object): Promise<unknown> };
    const inputs: ModelTurnRequest[] = [];
    const mock = vi.spyOn(OpenAIResponsesProvider.prototype, 'runTurn').mockImplementation(async function* (req) {
      const compacting = req.instructions.includes('context compactor');
      if (!compacting) inputs.push(structuredClone(req));
      const roll = !compacting && inputs.length <= 2;
      if (roll && inputs.length === 1) yield {type:'usage', inputTokens: 1_000_000, outputTokens: 1, cachedTokens: 0};
      yield {type:'completed', responseId:'test', outputText: compacting ? '{"lastCompletedAction":"drawn"}' : roll ? '' : 'done',
        toolCalls: roll ? [{callId:'r'+inputs.length,name:'dice.roll',parsedArguments:table,argumentsJson:JSON.stringify(table)}] : []};
    });
    try {
      expect(await handler.handle({id:'open',type:'PROJECT_OPEN_FOLDER',projectId,name:'chance',targetDir})).toMatchObject({ok:true});
      backend.credentials.openai='fixture';
      const user = { id: 'current', role: 'user', text: 'Roll for our game loop' };
      const earlier = { id: 'earlier', role: 'user', text: 'Another request' };
      const history = [earlier, user];
      (handler as unknown as { projectMessages: Map<string, object[]> }).projectMessages.set(projectId, history);
      const run = () => backend.runLiveRoleSession({ projectId, role:'conversation', sessionId:'conv-dice-project',
        latestTurn:user.text, intakeSource: user, maxRounds:4 });
      await run();
      expect(inputs).toHaveLength(3);
      expect(inputs[0]!.tools?.some(t=>t.name==='dice.roll')).toBe(true);
      expect(inputs[0]!.instructions).toContain('try trusting your luck (운빨)');
      expect(inputs[1]!.instructions).toBe(inputs[0]!.instructions);
      const receipt = inputs[1]!.input.find(r=>'content' in r && typeof r.content==='string' &&
        r.content.startsWith('DICE_RESULTS ')) as {content:string};
      const [draw] = JSON.parse(receipt.content.split('\n')[1]!);
      expect(draw).toMatchObject(table);
      expect(table.faces[draw.face - 1]).toBe(draw.choice);
      const handoff = (reasonId: string) => JSON.parse(intakeEvidence([
        { id: 'target', generation: 1, reasonId, state: 'NEW', subject: 'test' },
      ], history));
      expect(handoff(user.id).advisoryDraws).toEqual([draw]);
      expect(handoff(earlier.id).advisoryDraws).toBeUndefined();
      const output = inputs[2]!.input.find(x=>'type' in x && x.type==='function_call_output' && x.call_id==='r2') as {output:string};
      expect(JSON.parse(output.output)).toEqual({...draw,replay:true});
      expect(await handler.handle({id:'disable',type:'SET_APP_SETTINGS',enabledSkills:{'skill.dice':false}})).toMatchObject({ok:true});
      await run();
      expect(inputs[3]!.tools?.some(t=>t.name==='dice.roll')).toBe(false);
      expect(inputs[3]!.instructions).not.toContain('try trusting your luck (운빨)');
      expect(inputs[3]!.promptCacheKey).not.toEqual(inputs[0]!.promptCacheKey);
      expect(JSON.stringify(inputs[3]!.input)).not.toContain('DICE_RESULTS');
    } finally {
      mock.mockRestore();
      backend.credentials.openai=null;
      handler.shutdown();
      for (const path of [root,targetDir]) rmSync(path,{recursive:true,force:true});
    }
  });
});
