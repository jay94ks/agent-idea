import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

function exercise(domain: string) {
  const file = join(process.cwd(), 'fixtures', 'methodologies', domain, 'files', 'verification.json');
  return JSON.parse(readFileSync(file, 'utf8'));
}

describe('Worked methodology cases (synthetic data only)', () => {
  it('rejects changed transfers and never preapproves publication', () => {
    const record = exercise('wsl-windows');
    expect(record.publishAllowed).toBe(false);
    for (const step of record.runs) expect(step).toMatchObject({ status: 'NOT RUN', exitCode: null, evidence: null });
    for (const item of record.checks) expect(item.pinned === item.staged && item.staged === item.actual).toBe(item.matches);
  });

  it('keeps hypotheses, counterexamples and engineering constraints separate', () => {
    const paired = exercise('scientific-reasoning');
    const gains = paired.baseline.map((v: number, i: number) => v - paired.candidate[i]).sort((a: number,b: number) => a-b);
    const median = (gains[1] + gains[2]) / 2;
    expect(median).toBe(paired.medianGain);
    expect(median >= paired.requiredGain).toBe(paired.meetsTiming);
    const induction = exercise('inductive-reasoning');
    expect(Math.max(...induction.training)).toBeLessThanOrEqual(induction.widthPx);
    expect(induction.heldOut.filter((n: number) => n > induction.widthPx)).toEqual(induction.counterexamples);
    const design = exercise('software-engineering-reasoning');
    const valid = [];
    for (const v of design.variants) if (v.staleWrites === 0 && v.p95Ms <= design.requiredP95Ms) valid.push(v.name);
    expect(valid).toEqual(design.eligible);
  });

  it('uses a single start snapshot and is invariant under exchanging players', () => {
    const resolve = ([a,b]: number[], [x,y]: number[]) => x === y || (a === y && b === x) ? [a,b] : [x,y];
    for (const c of exercise('algorithmic-thinking').cases) {
      expect(resolve(c.start, c.target)).toEqual(c.result);
      expect(resolve([...c.start].reverse(), [...c.target].reverse()).reverse()).toEqual(c.result);
    }
  });

  it('inherits reset in every state and rejects prior-generation completions', () => {
    const machine = exercise('state-machines');
    const next = (state: string, event: string) => {
      for (const source of [state, machine.parent]) {
        const edges = machine.transitions.filter(([from, on]: string[]) => source === from && event === on);
        expect(edges.length).toBeLessThanOrEqual(1);
        if (edges.length) return edges[0][2];
      }
      return state;
    };
    let state = machine.initial;
    let generation = 1;
    for (const leaf of machine.children) expect(next(leaf, 'reset')).toBe(machine.initial);
    for (const [event, round, expected] of machine.trace) {
      if (round === generation) {
        state = next(state, event);
        if (event === 'reset') generation++;
      }
      expect(state).toBe(expected);
    }
  });

  it('checks mass closure, time-step convergence and observation denominators', () => {
    for (const row of exercise('chemistry').rows) {
      if (row.total <= 0) {
        expect(row.valid).toBe(false);
        continue;
      }
      expect(row.total - row.parts.reduce((a:number,b:number) => a+b, 0)).toBeCloseTo(row.residual);
      if (row.residual === 0) expect(row.parts[0] / row.total).toBeCloseTo(row.firstFraction);
    }
    const p = exercise('physics');
    expect(p.heightM + p.velocityMps * p.seconds + p.accelerationMps2 * p.seconds ** 2 / 2).toBe(p.referenceM);
    let error = Infinity;
    for (const step of p.steps) {
      let v = p.velocityMps, y = p.heightM;
      const dt = p.seconds / step.count;
      for (let i=0; i<step.count; i++) {
        v += p.accelerationMps2 * dt;
        y += v * dt;
      }
      expect(y).toBeCloseTo(step.heightM);
      expect(Math.abs(y-p.referenceM)).toBeLessThan(error);
      error = Math.abs(y-p.referenceM);
    }
    const b = exercise('biology');
    const visits = [...new Map<string, string>(b.reports).values()];
    expect(visits.filter(x => x !== 'missing')).toHaveLength(b.eligibleVisits);
    expect(visits.filter(x => x === 'detected')).toHaveLength(b.detectedVisits);
  });

  it('derives musical boundaries and separate simultaneous playback keys without rendering audio', () => {
    const cue = exercise('music');
    const bar = 60 * cue.quartersPerBar / cue.bpmQuarter;
    expect(Math.round(bar * cue.bars * cue.sampleRateHz)).toBe(cue.endFrameExclusive);
    expect(Math.ceil(cue.requestSeconds / bar) * bar).toBe(cue.nextBarSeconds);
    const sfx = exercise('sound-effects');
    const keys = new Set<string>();
    for (const e of sfx.events) if (e[0] === sfx.round) keys.add(e.join('/'));
    expect([...keys]).toEqual(sfx.eligibleKeys);
    expect(sfx.heard).toBeNull();
  });

  it('checks deformed anchors, focal crops and a hard constraint before ranking', () => {
    const mesh = exercise('character-modeling');
    expect(mesh.weights.reduce((a:number,b:number) => a+b, 0)).toBeCloseTo(1);
    for (const axis of [0,1,2]) {
      const pos = mesh.weights.reduce((v:number,w:number,i:number) => v + w * mesh.verticesCm[i][axis],0);
      expect(pos).toBeCloseTo(mesh.expectedCm[axis]);
    }
    expect(mesh.changedTopology === mesh.topology).toBe(mesh.reuse);
    const shot = exercise('illustration');
    const [l,t,r,b] = shot.focal;
    for (const c of shot.crops) {
      const [x,y,u,v] = c.bounds;
      expect(x <= l && y <= t && u >= r && v >= b).toBe(c.contains);
    }
    const design = exercise('concept-design');
    let score = -Infinity;
    let choice;
    for (const v of design.variants) {
      const value = 2 * v.recognition - v.cost;
      if (v.clear && v.cue && value > score) {
        score = value;
        choice = v.id;
      }
    }
    expect(choice).toBe(design.preferred);
  });

  it('rebuilds the dependent region and preserves unrelated world inputs', () => {
    const world = exercise('world-engine');
    const affected = new Set<string>([world.changed]);
    for (const key of affected) for (const child of world.dependencies[key]) affected.add(child);
    expect([...affected]).toEqual(world.affected);
    expect(Object.keys(world.dependencies).filter(k => !affected.has(k))).toEqual(world.preserved);
  });
});
