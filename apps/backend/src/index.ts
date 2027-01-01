export * from './onboarding.js';
export * from './ipc-server.js';

import { RealClock, type BudgetLimits, type Clock } from '@agent-idea/contracts';
import { PersistenceWorker, SqliteStore } from '@agent-idea/persistence';
import {
  FakeEffectAdapter,
  ProjectRuntime,
  RecoveryManager,
  type EffectAdapter,
} from '@agent-idea/runtime';

export interface HeadlessRuntimeOptions {
  projectId: string;
  dbPath: string;
  runtimeEpoch?: string;
  clock?: Clock;
  effectAdapter?: EffectAdapter;
  budgetLimits?: BudgetLimits;
}

export interface HeadlessRuntimeHost {
  runtime: ProjectRuntime;
  store: SqliteStore;
  persistence: PersistenceWorker;
  shutdown: () => void;
}

export function createHeadlessRuntime(options: HeadlessRuntimeOptions): HeadlessRuntimeHost {
  const clock = options.clock ?? new RealClock();
  const store = new SqliteStore(options.dbPath);
  const persistence = new PersistenceWorker(store, clock);
  const adapter = options.effectAdapter ?? new FakeEffectAdapter();
  const budgetLimits: BudgetLimits = options.budgetLimits ?? {
    applicationMaxTokens: 1_000_000,
    projectMaxTokens: 500_000,
    workGroupMaxTokens: 200_000,
    executionMaxTokens: 50_000,
    controlReservedTokens: 50_000,
  };

  const runtimeEpoch = options.runtimeEpoch ?? `epoch-${clock.now()}`;
  const runtime = RecoveryManager.recover(
    options.projectId,
    runtimeEpoch,
    clock,
    store,
    persistence,
    adapter,
    budgetLimits,
  );

  return {
    runtime,
    store,
    persistence,
    shutdown: () => {
      persistence.flush();
      store.close();
    },
  };
}
