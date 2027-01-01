import type { DecisionKind, InteractiveUiWidget, InteractiveWidgetAction } from '../types/runtime';

export function isDecisionKind(kind: string): kind is DecisionKind {
  return kind === 'question' || kind === 'approval' || kind === 'plan-review';
}

const FENCE_RE = /```(agent-ui|interactive-html)\s*\r?\n([\s\S]*?)```/gi;

function normalizeAction(raw: Record<string, unknown>): InteractiveWidgetAction {
  const allowed = new Set([
    'send-prompt',
    'preview-deliverable',
    'verify-deliverable',
    'sync-workspace',
    'open-detail',
    'open-tab',
  ]);
  const atRaw = String(raw.actionType ?? raw.type ?? 'send-prompt');
  const actionType = (allowed.has(atRaw) ? atRaw : 'send-prompt') as InteractiveWidgetAction['actionType'];
  const styleRaw = String(raw.style ?? 'secondary');
  const style = (styleRaw === 'primary' || styleRaw === 'danger' ? styleRaw : 'secondary') as InteractiveWidgetAction['style'];
  return {
    label: String(raw.label ?? 'Action'),
    style,
    actionType,
    prompt: typeof raw.prompt === 'string' ? raw.prompt : undefined,
    entryPath: typeof raw.entryPath === 'string' ? raw.entryPath : undefined,
    testCommand: typeof raw.testCommand === 'string' ? raw.testCommand : undefined,
    detailKind: raw.detailKind === 'checklist' || raw.detailKind === 'milestone' ? raw.detailKind : undefined,
    entityId: typeof raw.entityId === 'string' ? raw.entityId : undefined,
    tabKind:
      raw.tabKind === 'watch' ||
      raw.tabKind === 'pipeline' ||
      raw.tabKind === 'memory' ||
      raw.tabKind === 'inspector' ||
      raw.tabKind === 'preview'
        ? raw.tabKind
        : undefined,
  };
}

/**
 * Extracts fenced ```agent-ui``` JSON blocks and ```interactive-html``` blocks
 * from assistant/report markdown into structured InteractiveUiWidget cards.
 */
export function extractInlineWidgets(
  markdown: string,
  messageId: string,
): { cleanText: string; inlineWidgets: InteractiveUiWidget[] } {
  const inlineWidgets: InteractiveUiWidget[] = [];
  let idx = 0;

  const cleanText = markdown.replace(FENCE_RE, (full, lang: string, body: string) => {
    const trimmed = body.trim();
    if (!trimmed) return '';
    idx += 1;
    const wid = `${messageId}-inl-${idx}`;

    if (lang.toLowerCase() === 'interactive-html') {
      inlineWidgets.push({
        id: wid,
        kind: 'html',
        title: 'Interactive HTML Preview',
        html: trimmed,
        height: 280,
      });
      return '';
    }

    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      const rawKind = String(parsed.kind ?? parsed.type ?? 'actions');
      // Only backend-issued, revision-bound records can request a decision.
      if (isDecisionKind(rawKind)) return full;
      const kind: InteractiveUiWidget['kind'] =
        rawKind === 'html' || rawKind === 'metrics' || rawKind === 'deliverable-preview'
          ? rawKind
          : 'actions';
      inlineWidgets.push({
        id: typeof parsed.id === 'string' && parsed.id ? parsed.id : wid,
        kind,
        title: typeof parsed.title === 'string' && parsed.title ? parsed.title : 'Interactive Widget',
        description: typeof parsed.description === 'string' ? parsed.description : undefined,
        html: typeof parsed.html === 'string' ? parsed.html : undefined,
        height: typeof parsed.height === 'number' ? Math.max(120, Math.min(900, Math.round(parsed.height))) : undefined,
        entryPath: typeof parsed.entryPath === 'string' ? parsed.entryPath : undefined,
        verificationId: typeof parsed.verificationId === 'string' ? parsed.verificationId : undefined,
        actions: Array.isArray(parsed.actions)
          ? parsed.actions
              .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === 'object'))
              .map(normalizeAction)
          : undefined,
        items: Array.isArray(parsed.items)
          ? parsed.items
              .filter((it): it is Record<string, unknown> => Boolean(it && typeof it === 'object'))
              .map((it) => ({
                label: String(it.label ?? ''),
                value: String(it.value ?? ''),
                status:
                  it.status === 'ok' || it.status === 'warn' || it.status === 'fail'
                    ? it.status
                    : 'info',
                detail: typeof it.detail === 'string' ? it.detail : undefined,
              }))
          : undefined,
        table:
          parsed.table && typeof parsed.table === 'object' && !Array.isArray(parsed.table)
            ? (parsed.table as { columns: string[]; rows: string[][] })
            : undefined,
      });
      return '';
    } catch {
      return full;
    }
  });

  return {
    cleanText: cleanText.replace(/\n{3,}/g, '\n\n').trim(),
    inlineWidgets,
  };
}

/**
 * Wraps untrusted HTML inside a self-contained sandboxed srcdoc with strict CSP,
 * theme variables, automatic ResizeObserver height reporting, and a safe postMessage bridge.
 */
export function buildSandboxedWidgetSrcdoc(
  widgetId: string,
  html: string,
  darkMode: boolean,
): string {
  const bg = darkMode ? '#1c1d1a' : '#fbfaf7';
  const surface = darkMode ? '#242621' : '#ffffff';
  const ink = darkMode ? '#f0f1ec' : '#1b1b17';
  const muted = darkMode ? '#a4a79d' : '#63655c';
  const border = darkMode ? '#3a3d35' : '#e1dfd7';
  const accent = '#008265';
  const safeId = JSON.stringify(widgetId);

  const preamble = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none';" />
<style>
  :root {
    --bg: ${bg};
    --surface: ${surface};
    --ink: ${ink};
    --muted: ${muted};
    --border: ${border};
    --accent: ${accent};
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    background: var(--bg);
    color: var(--ink);
    font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    font-size: 13px;
    line-height: 1.5;
  }
  body { padding: 12px; }
  button {
    font-family: inherit;
    font-size: 12px;
    padding: 5px 10px;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: var(--surface);
    color: var(--ink);
    cursor: pointer;
  }
  button:hover { border-color: var(--accent); color: var(--accent); }
</style>
<script>
  window.agentUi = {
    sendPrompt: function (prompt) {
      window.parent.postMessage({ __agentWidget: true, widgetId: ${safeId}, type: 'action', action: { label: 'Prompt', actionType: 'send-prompt', prompt: String(prompt || '') } }, '*');
    },
    previewDeliverable: function (entryPath) {
      window.parent.postMessage({ __agentWidget: true, widgetId: ${safeId}, type: 'action', action: { label: 'Preview', actionType: 'preview-deliverable', entryPath: entryPath ? String(entryPath) : undefined } }, '*');
    },
    verifyDeliverable: function (entryPath, testCommand) {
      window.parent.postMessage({ __agentWidget: true, widgetId: ${safeId}, type: 'action', action: { label: 'Verify', actionType: 'verify-deliverable', entryPath: entryPath ? String(entryPath) : undefined, testCommand: testCommand ? String(testCommand) : undefined } }, '*');
    }
  };
  function reportHeight() {
    var h = Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0, 100);
    window.parent.postMessage({ __agentWidget: true, widgetId: ${safeId}, type: 'resize', height: Math.min(900, Math.ceil(h)) }, '*');
  }
  window.addEventListener('DOMContentLoaded', function () {
    reportHeight();
    if (typeof ResizeObserver !== 'undefined') {
      var ro = new ResizeObserver(reportHeight);
      ro.observe(document.documentElement);
      if (document.body) ro.observe(document.body);
    }
    setTimeout(reportHeight, 120);
  });
</script>
</head>
<body>
${html}
</body>
</html>`;
  return preamble;
}
