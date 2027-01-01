import Database from 'better-sqlite3';
import type {
  BudgetReservation,
  EffectRecord,
  LiveEvent,
} from '@agent-idea/contracts';

export interface JournalRow {
  journalSeq: number;
  event: LiveEvent;
  createdAt: number;
}

export interface SnapshotRecord {
  snapshotId: string;
  projectId: string;
  journalSeq: number;
  schemaVersion: number;
  checksum: string;
  stateJson: string;
  createdAt: number;
}

export class SqliteStore {
  private readonly db: Database.Database;
  private closed = false;

  constructor(dbPath: string) {
    this.db = new Database(dbPath);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');
    this.db.pragma('busy_timeout = 5000');
    this.db.pragma('synchronous = NORMAL');
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS journal_entries (
        journal_seq INTEGER PRIMARY KEY,
        event_id TEXT UNIQUE NOT NULL,
        project_id TEXT NOT NULL,
        runtime_epoch TEXT NOT NULL,
        durability TEXT NOT NULL,
        kind TEXT NOT NULL,
        source_id TEXT NOT NULL,
        causation_ids TEXT NOT NULL,
        correlation_id TEXT,
        generation_vector TEXT,
        assignment_epoch INTEGER,
        payload TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_journal_project_seq
        ON journal_entries(project_id, journal_seq);

      CREATE TABLE IF NOT EXISTS snapshots (
        snapshot_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        journal_seq INTEGER NOT NULL,
        schema_version INTEGER NOT NULL,
        checksum TEXT NOT NULL,
        state_json TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_snapshots_project_seq
        ON snapshots(project_id, journal_seq DESC);

      CREATE TABLE IF NOT EXISTS budget_reservations (
        reservation_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        work_group_id TEXT,
        execution_id TEXT,
        lane TEXT NOT NULL,
        reserved_tokens INTEGER NOT NULL,
        actual_tokens INTEGER,
        status TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        settled_at INTEGER
      );

      CREATE TABLE IF NOT EXISTS effect_records (
        operation_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        execution_id TEXT NOT NULL,
        target_hash TEXT NOT NULL,
        args_hash TEXT NOT NULL,
        safety_epoch INTEGER NOT NULL,
        ownership_epoch INTEGER NOT NULL,
        execution_epoch INTEGER NOT NULL,
        idempotency_key TEXT,
        state TEXT NOT NULL,
        outcome_json TEXT,
        updated_at INTEGER NOT NULL
      );
    `);
  }

  appendJournalBatch(rows: JournalRow[]): number {
    this.assertOpen();
    if (rows.length === 0) return this.getHighestJournalSeq();

    const insert = this.db.prepare(`
      INSERT OR IGNORE INTO journal_entries (
        journal_seq, event_id, project_id, runtime_epoch, durability,
        kind, source_id, causation_ids, correlation_id, generation_vector,
        assignment_epoch, payload, created_at
      ) VALUES (
        @journal_seq, @event_id, @project_id, @runtime_epoch, @durability,
        @kind, @source_id, @causation_ids, @correlation_id, @generation_vector,
        @assignment_epoch, @payload, @created_at
      )
    `);

    const tx = this.db.transaction((batch: JournalRow[]) => {
      for (const row of batch) {
        insert.run({
          journal_seq: row.journalSeq,
          event_id: row.event.eventId,
          project_id: row.event.projectId,
          runtime_epoch: row.event.runtimeEpoch,
          durability: row.event.durability,
          kind: row.event.kind,
          source_id: row.event.sourceId,
          causation_ids: JSON.stringify(row.event.causationIds),
          correlation_id: row.event.correlationId ?? null,
          generation_vector: row.event.generationVector
            ? JSON.stringify(row.event.generationVector)
            : null,
          assignment_epoch: row.event.assignmentEpoch ?? null,
          payload: JSON.stringify(row.event.payload ?? null),
          created_at: row.createdAt,
        });
      }
    });

    tx(rows);
    return this.getHighestJournalSeq();
  }

  getHighestJournalSeq(projectId?: string): number {
    this.assertOpen();
    const row = projectId
      ? (this.db
          .prepare(
            'SELECT COALESCE(MAX(journal_seq), 0) AS max_seq FROM journal_entries WHERE project_id = ?',
          )
          .get(projectId) as { max_seq: number })
      : (this.db
          .prepare('SELECT COALESCE(MAX(journal_seq), 0) AS max_seq FROM journal_entries')
          .get() as { max_seq: number });
    return row.max_seq;
  }

  readJournalTail(projectId: string, afterSeq = 0): JournalRow[] {
    this.assertOpen();
    const rows = this.db
      .prepare(
        `SELECT * FROM journal_entries
         WHERE project_id = ? AND journal_seq > ?
         ORDER BY journal_seq ASC`,
      )
      .all(projectId, afterSeq) as Array<{
      journal_seq: number;
      event_id: string;
      project_id: string;
      runtime_epoch: string;
      durability: 'EPHEMERAL' | 'JOURNALED' | 'DURABLE';
      kind: string;
      source_id: string;
      causation_ids: string;
      correlation_id: string | null;
      generation_vector: string | null;
      assignment_epoch: number | null;
      payload: string;
      created_at: number;
    }>;

    // Validate contiguous sequence with no gaps
    let expected = afterSeq;
    for (const r of rows) {
      if (expected > 0 && r.journal_seq !== expected + 1) {
        throw new Error(
          `Journal gap detected for project ${projectId}: expected ${expected + 1}, got ${r.journal_seq}`,
        );
      }
      expected = r.journal_seq;
    }

    return rows.map((r) => ({
      journalSeq: r.journal_seq,
      createdAt: r.created_at,
      event: {
        projectId: r.project_id,
        runtimeEpoch: r.runtime_epoch,
        eventId: r.event_id,
        liveSeq: r.journal_seq,
        journalSeq: r.journal_seq,
        kind: r.kind,
        durability: r.durability,
        sourceId: r.source_id,
        causationIds: JSON.parse(r.causation_ids) as string[],
        correlationId: r.correlation_id ?? undefined,
        generationVector: r.generation_vector
          ? (JSON.parse(r.generation_vector) as Record<string, number>)
          : undefined,
        assignmentEpoch: r.assignment_epoch ?? undefined,
        payload: JSON.parse(r.payload) as unknown,
      },
    }));
  }

  saveSnapshot(snapshot: SnapshotRecord): void {
    this.assertOpen();
    this.db
      .prepare(
        `INSERT OR REPLACE INTO snapshots (
          snapshot_id, project_id, journal_seq, schema_version, checksum, state_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        snapshot.snapshotId,
        snapshot.projectId,
        snapshot.journalSeq,
        snapshot.schemaVersion,
        snapshot.checksum,
        snapshot.stateJson,
        snapshot.createdAt,
      );
  }

  loadLatestSnapshot(projectId: string): SnapshotRecord | undefined {
    this.assertOpen();
    const row = this.db
      .prepare(
        `SELECT * FROM snapshots
         WHERE project_id = ?
         ORDER BY journal_seq DESC
         LIMIT 1`,
      )
      .get(projectId) as
      | {
          snapshot_id: string;
          project_id: string;
          journal_seq: number;
          schema_version: number;
          checksum: string;
          state_json: string;
          created_at: number;
        }
      | undefined;

    if (!row) return undefined;
    return {
      snapshotId: row.snapshot_id,
      projectId: row.project_id,
      journalSeq: row.journal_seq,
      schemaVersion: row.schema_version,
      checksum: row.checksum,
      stateJson: row.state_json,
      createdAt: row.created_at,
    };
  }

  saveBudgetReservation(res: BudgetReservation): void {
    this.assertOpen();
    this.db
      .prepare(
        `INSERT OR REPLACE INTO budget_reservations (
          reservation_id, project_id, work_group_id, execution_id, lane,
          reserved_tokens, actual_tokens, status, created_at, settled_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        res.reservationId,
        res.projectId,
        res.workGroupId ?? null,
        res.executionId ?? null,
        res.lane,
        res.reservedTokens,
        res.actualTokens ?? null,
        res.status,
        res.createdAt,
        res.settledAt ?? null,
      );
  }

  loadBudgetReservations(projectId: string): BudgetReservation[] {
    this.assertOpen();
    const rows = this.db
      .prepare('SELECT * FROM budget_reservations WHERE project_id = ?')
      .all(projectId) as Array<{
      reservation_id: string;
      project_id: string;
      work_group_id: string | null;
      execution_id: string | null;
      lane: 'WORK' | 'CONTROL';
      reserved_tokens: number;
      actual_tokens: number | null;
      status: 'RESERVED' | 'SETTLED' | 'UNKNOWN';
      created_at: number;
      settled_at: number | null;
    }>;

    return rows.map((r) => ({
      reservationId: r.reservation_id,
      projectId: r.project_id,
      workGroupId: r.work_group_id ?? undefined,
      executionId: r.execution_id ?? undefined,
      lane: r.lane,
      reservedTokens: r.reserved_tokens,
      actualTokens: r.actual_tokens ?? undefined,
      status: r.status,
      createdAt: r.created_at,
      settledAt: r.settled_at ?? undefined,
    }));
  }

  saveEffectRecord(eff: EffectRecord): void {
    this.assertOpen();
    this.db
      .prepare(
        `INSERT OR REPLACE INTO effect_records (
          operation_id, project_id, execution_id, target_hash, args_hash,
          safety_epoch, ownership_epoch, execution_epoch, idempotency_key,
          state, outcome_json, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        eff.operationId,
        eff.projectId,
        eff.executionId,
        eff.targetHash,
        eff.argsHash,
        eff.safetyEpoch,
        eff.ownershipEpoch,
        eff.executionEpoch,
        eff.idempotencyKey ?? null,
        eff.state,
        eff.outcome !== undefined ? JSON.stringify(eff.outcome) : null,
        eff.updatedAt,
      );
  }

  loadEffectRecords(projectId: string): EffectRecord[] {
    this.assertOpen();
    const rows = this.db
      .prepare('SELECT * FROM effect_records WHERE project_id = ?')
      .all(projectId) as Array<{
      operation_id: string;
      project_id: string;
      execution_id: string;
      target_hash: string;
      args_hash: string;
      safety_epoch: number;
      ownership_epoch: number;
      execution_epoch: number;
      idempotency_key: string | null;
      state: EffectRecord['state'];
      outcome_json: string | null;
      updated_at: number;
    }>;

    return rows.map((r) => ({
      operationId: r.operation_id,
      projectId: r.project_id,
      executionId: r.execution_id,
      targetHash: r.target_hash,
      argsHash: r.args_hash,
      safetyEpoch: r.safety_epoch,
      ownershipEpoch: r.ownership_epoch,
      executionEpoch: r.execution_epoch,
      idempotencyKey: r.idempotency_key ?? undefined,
      state: r.state,
      outcome: r.outcome_json ? (JSON.parse(r.outcome_json) as unknown) : undefined,
      updatedAt: r.updated_at,
    }));
  }

  compactJournalUpTo(projectId: string, seq: number): { compactedRows: number } {
    this.assertOpen();
    const snap = this.loadLatestSnapshot(projectId);
    if (!snap || snap.journalSeq < seq) {
      throw new Error(`COMPACTION_REQUIRES_VERIFIED_SNAPSHOT_AT_OR_AFTER:${seq}`);
    }
    const info = this.db
      .prepare('DELETE FROM journal_entries WHERE project_id = ? AND journal_seq <= ?')
      .run(projectId, seq);
    return { compactedRows: info.changes };
  }

  close(): void {
    if (!this.closed) {
      this.closed = true;
      this.db.close();
    }
  }

  private assertOpen(): void {
    if (this.closed) {
      throw new Error('SqliteStore is closed');
    }
  }
}
