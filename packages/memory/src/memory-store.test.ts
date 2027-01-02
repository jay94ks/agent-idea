import { describe, expect, it } from 'vitest';
import { MemoryStore, type MemoryEntry } from './index.js';

function memory(id: string, content: string, fields: Partial<MemoryEntry> = {}): MemoryEntry {
  return {
    id, content, kind: 'domain', scope: { projectId: 'p' }, sourceRefs: [],
    evidenceKind: 'observed', validity: 'active', confidence: 0.9, significance: 0.75,
    retentionClass: 'test', createdAt: 1, applicableWhen: [], counterexamples: [],
    memoryRevision: 1, derivedFromRefs: [], falsificationConditions: [], ...fields,
  };
}

function seed(...entries: MemoryEntry[]) {
  const store = new MemoryStore('p', new Map([
    ['writer', 'executor'], ['peer', 'executor'], ['critic', 'reviewer'],
  ]));
  expect(store.applyPatch({
    id: 'patch', agentId: 'writer', baseHead: store.getHead('writer'),
    contextEpoch: 1, generationVector: {}, observedThrough: 'event',
    operations: entries.map(entry => ({ op: 'ADD', targetIds: [entry.id], entry, sourceRefs: entry.sourceRefs })),
  }).committed).toBe(true);
  return store;
}

const spontaneous = { spontaneous: true };

describe('MemoryStore task relevance', () => {
  it('keeps old scope instructions and generated receipts out of proactive suggestions', () => {
    const rows = [
      memory('pending', 'Attempt pending review for optics', { retentionClass: 'session-lesson' }),
      memory('verdict', 'Wave 2 review (PASS): optics', { retentionClass: 'session-lesson' }),
      memory('scope', 'Only permitted edits are in optics', { retentionClass: 'session-compaction' }),
      memory('file', 'optics.md must be the only project file written', { retentionClass: 'session-compaction' }),
      memory('output', 'optics.md is the only project output', { retentionClass: 'session-compaction' }),
      memory('lock', 'Check optics. Do not alter existing files.', { retentionClass: 'session-compaction' }),
      memory('read-only', 'optics 기존 파일 수정 금지', { retentionClass: 'session-compaction' }),
      memory('summary', 'executor compacted at epoch 3: optics', { retentionClass: 'session-compaction' }),
      memory('local', '이번 작업에서 optics만 편집', { retentionClass: 'session-compaction' }),
    ];
    const lesson = memory('useful', 'Calibrate optics before measurement', { retentionClass: 'session-compaction' });
    const store = seed(...rows, lesson);
    expect(store.search('writer', 'optics', 10)).toHaveLength(rows.length + 1);
    expect(store.search('writer', 'optics', 10, spontaneous)).toEqual([lesson]);
  });

  it('keeps partial and metadata searches explicit, even with a long automatic cue', () => {
    const entry = memory('unrelated', 'executor compacted at epoch 7: rendering the report', {
      applicableWhen: ['executor'], sourceRefs: ['session:executor-imaging', 'epoch:7'],
    });
    const store = seed(entry);
    for (const cue of ['', 'and the in', 'executor epoch imaging domain', 'ring', 'the ring in imaging']) {
      expect(store.search('writer', cue, 10, spontaneous)).toEqual([]);
      expect(store.search('writer', cue, 10)).toEqual([entry]);
    }
  });

  it('matches task conditions and source names, including common Korean particle variants', () => {
    const signal = memory('signal', '신호의 도착 시각', { applicableWhen: ['송신기에서'] });
    const file = memory('file', '기준값', { sourceRefs: ['samples/수신기.csv'] });
    const store = seed(signal, file);
    expect(store.search('writer', '송신기는 신호를 수신기로 전달', 10, spontaneous)).toEqual([signal, file]);
    expect(store.search('writer', '신호를', 10, spontaneous)).toEqual([signal]);
    expect(store.search('writer', '수신기를', 10, spontaneous)).toEqual([file]);
  });

  it('ranks the relevant meaning of an ambiguous term above repeated boilerplate', () => {
    const address = memory('z', 'TCP port allocation');
    const vessels = memory('a', 'Review port arrivals');
    const freight = memory('b', 'Review port freight');
    const store = seed(vessels, freight, address);
    expect(store.search('writer', 'Review the port and review the TCP settings. Review.', 10, spontaneous))
      .toEqual([address, vessels, freight]);
  });

  it('breaks lexical ties by observation then significance and recency', () => {
    const hypothesis = memory('a', 'latency', { evidenceKind: 'hypothesis', significance: 1 });
    const previous = memory('b', 'latency');
    const latest = memory('z', 'latency', { createdAt: 2 });
    expect(seed(previous, hypothesis, latest).search('writer', 'latency', 10, spontaneous))
      .toEqual([latest, previous, hypothesis]);
  });

  it('applies agent, role and lifetime filters before either search or term counting', () => {
    const scoped = memory('private', 'TCP', { scope: { projectId: 'p', agentId: 'writer' } });
    const restricted = memory('norm', 'TCP', { kind: 'norm' });
    const expired = memory('expired', 'TCP', { expiresAt: 10 });
    const stale = memory('stale', 'TCP', { validity: 'historical' });
    const visible = memory('z', 'TCP');
    const tie = memory('a', 'port');
    const store = seed(scoped, restricted, expired, stale, visible, tie);
    for (const options of [{}, spontaneous]) {
      expect(store.search('writer', 'TCP', 10, options)).toEqual([restricted, scoped, visible]);
      expect(store.search('peer', 'TCP', 10, options)).toEqual([restricted, visible]);
      expect(store.search('critic', 'TCP', 10, options)).toEqual([visible]);
      expect(store.search('unknown', 'TCP', 10, options)).toEqual([]);
    }
    expect(store.search('critic', 'port TCP', 10, spontaneous)).toEqual([tie, visible]);
  });
});
