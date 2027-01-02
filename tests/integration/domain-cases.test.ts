import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

function exercise(domain: string) {
  const file = join(process.cwd(), 'fixtures', 'methodologies', domain, 'files', 'verification.json');
  return JSON.parse(readFileSync(file, 'utf8'));
}

describe('Worked methodology cases (synthetic data only)', () => {
  it('separates convergence from acceptance and reports the missing crossing in a control', () => {
    const s = exercise('simulation-modeling');
    const exact = s.initialPositionM + s.initialVelocityMps * s.durationS + s.accelerationMps2 * s.durationS ** 2 / 2;
    let previous = Infinity;
    for (const [i, count] of s.steps.entries()) {
      const dt = s.durationS / count;
      for (const acceleration of [s.accelerationMps2, s.controlAccelerationMps2]) {
        let x = s.initialPositionM;
        let v = s.initialVelocityMps;
        let reached = false;
        for (let j = 0; j < count; j++) {
          x += dt * v;
          v += dt * acceleration;
          reached ||= x >= s.markerM;
        }
        if (acceleration === s.controlAccelerationMps2) {
          expect(reached).toBe(s.controlCrosses);
          continue;
        }
        expect(reached).toBe(true);
        expect(x).toBeCloseTo(s.expectedFinalM[i], 10);
        const error = Math.abs(x - exact);
        if (i) expect(previous / error).toBeCloseTo(2);
        expect(error <= s.toleranceM).toBe(s.withinTolerance[i]);
        previous = error;
      }
    }
  });

  it('rejects a caption change, camera translation and a saturated midpoint with the same final appearance', () => {
    const v = exercise('scientific-visualization');
    const failures = [];
    for (const frame of v.cases) {
      const distance = frame.rightPx - frame.leftPx;
      const projected = v.pixelsPerM * (v.restM + v.displacementGain * frame.extensionM);
      const agrees = Math.abs(distance - projected) <= v.tolerancePx;
      expect(agrees, frame.id).toBe(frame.matches);
      if (!agrees) failures.push(frame.id);
    }
    expect(failures).toEqual(['caption-only', 'camera-only', 'early-saturation']);
  });

  it('rejects changed transfers and never preapproves publication', () => {
    const record = exercise('wsl-windows');
    expect(record.publishAllowed).toBe(false);
    for (const step of record.runs) expect(step).toMatchObject({ status: 'NOT RUN', exitCode: null, evidence: null });
    for (const item of record.checks) expect(item.pinned === item.staged && item.staged === item.actual).toBe(item.matches);
  });

  it('distinguishes a positive control from ambiguous non-detection', () => {
    const record = exercise('related-concepts');
    for (const example of record.cases) {
      expect(record.thresholds.map((limit: number) => example.input >= limit)).toEqual(example.detected);
    }
    const outcomes = Object.fromEntries(record.cases.map((c: { label: string, detected: boolean[] }) => [c.label, c.detected]));
    expect(outcomes.control).toEqual([true, true]);
    expect(outcomes.weak).toEqual([false, true]);
    expect(outcomes.absent).toEqual([false, false]);
    expect(outcomes.weaker).toEqual(outcomes.absent);
  });

  it('deduplicates reports and preserves different interpretations of a single measurement', () => {
    const record = exercise('research-synthesis');
    const series = new Set(record.reports.map((r: { observationId: string }) => r.observationId));
    expect(series.size).toEqual(record.independentSeries);
    expect(series.size).toBeLessThan(record.reports.length);
    const loss = (record.before - record.minimum) / record.before;
    const ratios = new Set<number>();
    for (const m of record.models) {
      const ratio = Math.sqrt(loss / m.targetFraction);
      expect(ratio).toBeCloseTo(m.expectedRatio, 9);
      expect(ratio ** 2).toBeCloseTo(m.isolatedDip, 9);
      ratios.add(ratio);
    }
    expect(ratios.size).toBe(2);
    expect(record.uniqueSizeEstablished).toBe(false);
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
