<script setup lang="ts">
import { computed } from 'vue';
import { renderMarkdownToSafeHtml } from '../utils/markdown';

const props = defineProps<{
  content: string;
  compact?: boolean;
}>();

const html = computed(() => renderMarkdownToSafeHtml(props.content ?? ''));

function onClick(ev: MouseEvent) {
  const target = ev.target as HTMLElement | null;
  const copyBtn = target?.closest('[data-copy-code]') as HTMLButtonElement | null;
  if (!copyBtn) return;
  const block = copyBtn.closest('.md-code-block');
  const codeText = block?.querySelector('pre code')?.textContent ?? '';
  if (!codeText) return;
  void navigator.clipboard?.writeText(codeText).then(() => {
    const prev = copyBtn.textContent;
    copyBtn.textContent = 'Copied';
    setTimeout(() => {
      copyBtn.textContent = prev || 'Copy';
    }, 1200);
  });
}
</script>

<template>
  <div :class="['md-prose', { 'md-compact': props.compact }]" v-html="html" @click="onClick" />
</template>

<style scoped>
.md-prose { font-size: 13.5px; line-height: 1.65; color: var(--ink); word-break: break-word; }
.md-prose.md-compact { font-size: 12.5px; line-height: 1.55; }
.md-prose :deep(.md-heading) { margin: 14px 0 6px; font-weight: 700; color: var(--ink); line-height: 1.3; }
.md-prose :deep(.md-heading:first-child) { margin-top: 0; }
.md-prose :deep(.md-h1) { font-size: 1.28em; border-bottom: 1px solid var(--border); padding-bottom: 4px; }
.md-prose :deep(.md-h2) { font-size: 1.15em; }
.md-prose :deep(.md-h3) { font-size: 1.04em; }
.md-prose :deep(.md-h4) { font-size: 0.96em; color: var(--ink-muted); }
.md-prose :deep(.md-p) { margin: 6px 0; }
.md-prose :deep(.md-p:first-child) { margin-top: 0; }
.md-prose :deep(.md-p:last-child) { margin-bottom: 0; }
.md-prose :deep(.md-ul), .md-prose :deep(.md-ol) { margin: 6px 0; padding-left: 20px; }
.md-prose :deep(.md-ul li), .md-prose :deep(.md-ol li) { margin: 3px 0; }
.md-prose :deep(.md-task-item) { list-style: none; margin-left: -16px; display: flex; align-items: baseline; gap: 6px; }
.md-prose :deep(.md-blockquote) { margin: 8px 0; padding: 6px 12px; border-left: 3px solid var(--accent); background: var(--surface-alt); border-radius: 0 6px 6px 0; color: var(--ink-muted); }
.md-prose :deep(.md-hr) { border: none; border-top: 1px solid var(--border); margin: 12px 0; }
.md-prose :deep(.md-code) { background: var(--paper); border: 1px solid var(--border); padding: 1px 5px; border-radius: 4px; font-family: 'Geist Mono', 'Nanum Gothic Coding', monospace; font-size: 0.88em; }
.md-prose :deep(.md-code-block) { margin: 8px 0; border-radius: 8px; overflow: hidden; border: 1px solid #2b2e29; background: #141513; }
.md-prose :deep(.md-code-header) { display: flex; justify-content: space-between; align-items: center; padding: 4px 10px; background: #1e201d; border-bottom: 1px solid #2b2e29; font-size: 11px; color: #b7beb2; }
.md-prose :deep(.md-code-lang) { text-transform: uppercase; letter-spacing: 0.04em; font-weight: 600; }
.md-prose :deep(.md-copy-btn) { background: transparent; border: 1px solid #3c403a; color: #d5dcd1; border-radius: 4px; padding: 1px 7px; font-size: 10px; cursor: pointer; }
.md-prose :deep(.md-copy-btn:hover) { border-color: var(--accent); color: #fff; }
.md-prose :deep(.md-pre) { margin: 0; padding: 10px 12px; overflow-x: auto; font-family: 'Geist Mono', 'Nanum Gothic Coding', monospace; font-size: 12px; line-height: 1.5; color: #f0f2ed; background: #141513; }
.md-prose :deep(.md-table-wrap) { margin: 8px 0; overflow-x: auto; border: 1px solid var(--border); border-radius: 8px; }
.md-prose :deep(.md-table) { width: 100%; border-collapse: collapse; font-size: 12.5px; background: var(--surface); }
.md-prose :deep(.md-table th) { background: var(--surface-alt); font-weight: 600; color: var(--ink); padding: 7px 10px; border-bottom: 1px solid var(--border); white-space: nowrap; }
.md-prose :deep(.md-table td) { padding: 6px 10px; border-bottom: 1px solid var(--border); vertical-align: top; }
.md-prose :deep(.md-table tbody tr:last-child td) { border-bottom: none; }
.md-prose :deep(.md-table tbody tr:hover) { background: var(--surface-alt); }
.md-prose :deep(.md-link) { color: var(--accent); text-decoration: underline; text-underline-offset: 2px; }
</style>
