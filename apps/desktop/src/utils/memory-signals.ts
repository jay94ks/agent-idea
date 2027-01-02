import { computed, ref, watch } from 'vue';
import { useRuntimeStore } from '../stores/runtime';

// Both the Pipeline and Memory panes may stay mounted while a project is idle.
// Drop content at expiry without waiting for a new backend snapshot.
export function useMemorySignals() {
  const store = useRuntimeStore();
  const now = ref(Date.now());
  watch(() => store.memorySummary.recentSignals, (items, _, onCleanup) => {
    let timer: ReturnType<typeof setTimeout>;
    function expire() {
      now.value = Date.now();
      const next = Math.min(...(items ?? []).map(s => s.expiresAt ?? 0).filter(t => t > now.value));
      if (Number.isFinite(next)) timer = setTimeout(expire, Math.min(next - now.value, 60_000));
    }
    expire();
    onCleanup(() => clearTimeout(timer));
  }, { immediate: true });
  return computed(() => (store.memorySummary.recentSignals ?? []).filter(s => !s.expiresAt || s.expiresAt > now.value));
}
