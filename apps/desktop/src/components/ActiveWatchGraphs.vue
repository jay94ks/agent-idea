<script setup lang="ts">
import * as echarts from 'echarts/core';
import { BarChart, GraphChart, LineChart } from 'echarts/charts';
import { GridComponent, LegendComponent, TooltipComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { useI18n } from '../i18n';
import { useRuntimeStore } from '../stores/runtime';

echarts.use([BarChart, GraphChart, LineChart, GridComponent, LegendComponent, TooltipComponent, CanvasRenderer]);

const store = useRuntimeStore();
const { t } = useI18n();

const dagEl = ref<HTMLDivElement | null>(null);
const cacheEl = ref<HTMLDivElement | null>(null);
let dagChart: echarts.ECharts | null = null;
let cacheChart: echarts.ECharts | null = null;
let resizeObserver: ResizeObserver | null = null;

const proj = computed(() => store.currentProject);

const cacheStats = computed(() => {
  const sessions = proj.value?.sessions ?? [];
  let totalIn = 0;
  let totalCached = 0;
  let reuses = 0;
  for (const s of sessions) {
    totalIn += s.totalInputTokens ?? 0;
    totalCached += s.totalCachedTokens ?? 0;
    if ((s.reuseCount ?? 1) > 1) reuses += (s.reuseCount ?? 1) - 1;
  }
  const hitRate = totalIn > 0 ? Math.round((totalCached / totalIn) * 100) : 0;
  return { totalIn, totalCached, hitRate, reuses };
});

function nodeColor(kind: string, state?: string): string {
  if (state === 'DONE' || state === 'SUCCEEDED' || state === 'PASS') return '#10b981';
  if (state === 'RUNNING' || state === 'EXEC' || state === 'VERIFY' || state === 'VERIFYING') return '#f59e0b';
  if (state === 'FAILED' || state === 'FAIL' || state === 'BLOCKED') return '#ef4444';
  if (kind === 'role') return '#6366f1';
  if (kind === 'checklist') return '#38bdf8';
  return '#8b5cf6';
}

function renderDag() {
  if (!dagChart || !proj.value) return;
  const dark = store.darkMode;
  const p = proj.value;

  const nodes: Array<Record<string, unknown>> = [];
  const links: Array<Record<string, unknown>> = [];

  // Role nodes along top
  const roles = ['conversation', 'coordinator', 'executor', 'reviewer', 'reporter'];
  roles.forEach((role, idx) => {
    const sess = p.sessions.find((s) => s.role === role && !s.archived) ?? p.sessions.find((s) => s.role === role);
    nodes.push({
      id: `role:${role}`,
      name: role.toUpperCase(),
      x: 100 + idx * 145,
      y: 70,
      symbolSize: sess?.state === 'RUNNING' ? 44 : 36,
      itemStyle: { color: nodeColor('role', sess?.state) },
      label: { show: true, color: dark ? '#f1f5f9' : '#0f172a', fontSize: 10 },
      sessionId: sess?.sessionId,
      value: sess ? `${sess.modelId} | hit ${sess.cacheHitRatePct ?? 0}% | reuse #${sess.reuseCount ?? 1}` : 'idle',
    });
    if (idx > 0) {
      links.push({
        source: `role:${roles[idx - 1]}`,
        target: `role:${role}`,
        lineStyle: { color: '#6366f1', width: 2, curveness: 0.1 },
      });
    }
  });

  // Checklists row
  p.checklists.forEach((c, idx) => {
    nodes.push({
      id: `chk:${c.id}`,
      name: c.subject.slice(0, 14),
      x: 120 + idx * 135,
      y: 195,
      symbol: 'roundRect',
      symbolSize: [86, 30],
      itemStyle: { color: nodeColor('checklist', c.state) },
      label: { show: true, color: '#ffffff', fontSize: 9 },
      value: `${c.id} (g${c.generation}) · ${c.state}`,
    });
    links.push({
      source: 'role:conversation',
      target: `chk:${c.id}`,
      lineStyle: { color: '#38bdf8', width: 1.2, type: 'dashed' },
    });
  });

  // Milestones row with dependencyIds edges
  p.milestones.forEach((m, idx) => {
    nodes.push({
      id: `ms:${m.id}`,
      name: (m.title || m.id).slice(0, 14),
      x: 120 + idx * 145,
      y: 315,
      symbolSize: 32,
      itemStyle: { color: nodeColor('milestone', m.state) },
      label: { show: true, color: dark ? '#e2e8f0' : '#1e293b', fontSize: 9 },
      sessionId: m.assignedSessionId,
      value: `${m.id} (r${m.revision}) · ${m.state}${m.reviewVerdict ? ` · ${m.reviewVerdict}` : ''}`,
    });
    if (m.dependencyIds.length > 0) {
      for (const dep of m.dependencyIds) {
        links.push({
          source: `ms:${dep}`,
          target: `ms:${m.id}`,
          lineStyle: { color: '#10b981', width: 2 },
        });
      }
    } else {
      links.push({
        source: 'role:coordinator',
        target: `ms:${m.id}`,
        lineStyle: { color: '#94a3b8', width: 1.2 },
      });
    }
  });

  dagChart.setOption({
    backgroundColor: 'transparent',
    tooltip: {
      trigger: 'item',
      formatter: (params: unknown) => {
        const pt = params as { name?: string; value?: string };
        return `<strong>${pt.name ?? ''}</strong><br/>${pt.value ?? ''}`;
      },
    },
    series: [
      {
        type: 'graph',
        layout: 'none',
        roam: true,
        edgeSymbol: ['circle', 'arrow'],
        edgeSymbolSize: [4, 9],
        data: nodes,
        links,
        emphasis: { focus: 'adjacency' },
      },
    ],
  });
}

function renderCacheChart() {
  if (!cacheChart || !proj.value) return;
  const dark = store.darkMode;
  const sessions = proj.value.sessions.slice(-8);
  const labels = sessions.map((s) => `${s.role.slice(0, 4)}#${s.reuseCount ?? 1}`);
  const cached = sessions.map((s) => s.totalCachedTokens ?? 0);
  const uncached = sessions.map((s) => Math.max(0, (s.totalInputTokens ?? 0) - (s.totalCachedTokens ?? 0)));
  const hitRates = sessions.map((s) => s.cacheHitRatePct ?? 0);

  cacheChart.setOption({
    backgroundColor: 'transparent',
    tooltip: { trigger: 'axis' },
    legend: {
      top: 4,
      textStyle: { color: dark ? '#cbd5e1' : '#334155', fontSize: 11 },
    },
    grid: { left: 48, right: 44, top: 34, bottom: 32 },
    xAxis: {
      type: 'category',
      data: labels,
      axisLabel: { color: dark ? '#94a3b8' : '#475569', fontSize: 10 },
    },
    yAxis: [
      {
        type: 'value',
        name: 'tok',
        axisLabel: { color: dark ? '#94a3b8' : '#475569', fontSize: 10 },
        splitLine: { lineStyle: { color: dark ? 'rgba(51,65,85,0.45)' : 'rgba(203,213,225,0.6)' } },
      },
      {
        type: 'value',
        min: 0,
        max: 100,
        axisLabel: { formatter: '{value}%', color: dark ? '#94a3b8' : '#475569', fontSize: 10 },
        splitLine: { show: false },
      },
    ],
    series: [
      {
        name: t('watch.cachedTokens'),
        type: 'bar',
        stack: 'in',
        itemStyle: { color: '#10b981' },
        data: cached,
      },
      {
        name: t('watch.uncachedTokens'),
        type: 'bar',
        stack: 'in',
        itemStyle: { color: '#6366f1' },
        data: uncached,
      },
      {
        name: t('watch.cacheHitRate'),
        type: 'line',
        yAxisIndex: 1,
        smooth: true,
        itemStyle: { color: '#f59e0b' },
        data: hitRates,
      },
    ],
  });
}

function initCharts() {
  if (dagEl.value) {
    dagChart = echarts.init(dagEl.value);
    dagChart.on('click', (params: unknown) => {
      const data = (params as { data?: { sessionId?: string } }).data;
      if (data?.sessionId) store.openObserverForSession(data.sessionId);
    });
  }
  if (cacheEl.value) {
    cacheChart = echarts.init(cacheEl.value);
  }
  resizeObserver = new ResizeObserver(() => {
    dagChart?.resize();
    cacheChart?.resize();
  });
  if (dagEl.value) resizeObserver.observe(dagEl.value);
  if (cacheEl.value) resizeObserver.observe(cacheEl.value);
  renderDag();
  renderCacheChart();
}

onMounted(() => {
  initCharts();
});

onUnmounted(() => {
  resizeObserver?.disconnect();
  dagChart?.dispose();
  cacheChart?.dispose();
  dagChart = null;
  cacheChart = null;
});

watch(
  () => [
    store.lastPushSeq,
    store.darkMode,
    store.locale,
    proj.value?.projectId,
    proj.value?.sessions.length,
    proj.value?.checklists.length,
    proj.value?.milestones.length,
  ],
  () => {
    renderDag();
    renderCacheChart();
  },
);
</script>

<template>
  <section class="graphs-grid">
    <div class="graph-card">
      <div class="graph-head">
        <strong>{{ t('watch.dagGraphTitle') }}</strong>
        <span class="pill pill-muted">{{ (proj?.checklists.length ?? 0) + (proj?.milestones.length ?? 0) }}</span>
      </div>
      <div ref="dagEl" class="chart-box"></div>
    </div>

    <div class="graph-card">
      <div class="graph-head">
        <strong>{{ t('watch.cacheChartTitle') }}</strong>
        <div class="kpi-pills">
          <span class="pill pill-live">{{ t('watch.cacheHitRate') }}: {{ cacheStats.hitRate }}%</span>
          <span class="pill pill-info">{{ t('watch.reusedTurns') }}: {{ cacheStats.reuses }}</span>
          <span class="pill pill-muted">{{ t('watch.estimatedSavings') }}: {{ cacheStats.totalCached.toLocaleString() }}</span>
        </div>
      </div>
      <div ref="cacheEl" class="chart-box"></div>
    </div>
  </section>
</template>

<style scoped>
.graphs-grid {
  display: grid;
  grid-template-columns: 1.15fr 1fr;
  gap: 12px;
}
.graph-card {
  min-width: 0;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.graph-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  font-size: 13px;
}
.kpi-pills {
  display: flex;
  gap: 5px;
  flex-wrap: wrap;
}
.chart-box {
  width: 100%;
  height: 255px;
}
@container (max-width: 820px) {
  .graphs-grid {
    grid-template-columns: 1fr;
  }
}
</style>
