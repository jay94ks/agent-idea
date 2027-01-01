/**
 * Shared XSS-safe GitHub-Flavored Markdown (GFM) renderer for human-facing
 * chat replies, published reports, Inspector diagnostics, and linked docs.
 *
 * Security invariants:
 * - Escapes all raw HTML entities BEFORE any Markdown transformation.
 * - Blocks unsafe link protocols (`javascript:`, `data:`, `vbscript:`).
 */

export function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeHref(rawUrl: string): string | null {
  const trimmed = rawUrl.trim().replace(/&amp;/g, '&');
  if (!trimmed) return null;
  if (/^(?:https?:|mailto:|#)/i.test(trimmed)) {
    return escapeHtml(trimmed);
  }
  return null;
}

function renderInline(escapedLine: string): string {
  const codeTokens: string[] = [];
  let s = escapedLine.replace(/`([^`]+)`/g, (_m, code: string) => {
    const idx = codeTokens.push(`<code class="md-code">${code}</code>`) - 1;
    return `\u0000CODE${idx}\u0000`;
  });

  // Safe links [label](url)
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, label: string, url: string) => {
    const safe = sanitizeHref(url);
    if (!safe) return `${label} (${url})`;
    const isExternal = /^https?:/i.test(url.trim());
    return `<a class="md-link" href="${safe}"${isExternal ? ' target="_blank" rel="noopener noreferrer"' : ''}>${label}</a>`;
  });

  // Bold, italic, strikethrough
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/__([^_]+)__/g, '<strong>$1</strong>');
  s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>');
  s = s.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?:;]|$)/g, '$1<em>$2</em>');

  // Restore inline code tokens
  s = s.replace(/\u0000CODE(\d+)\u0000/g, (_m, idxStr: string) => codeTokens[Number(idxStr)] ?? '');
  return s;
}

function parseTableCells(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((c) => c.trim());
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|') && !trimmed.includes('-')) return false;
  const cells = parseTableCells(trimmed);
  return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function getColumnAlignments(sepLine: string): Array<'left' | 'center' | 'right'> {
  return parseTableCells(sepLine).map((c) => {
    const left = c.startsWith(':');
    const right = c.endsWith(':');
    if (left && right) return 'center';
    if (right) return 'right';
    return 'left';
  });
}

export function renderMarkdownToSafeHtml(raw: string): string {
  if (!raw) return '';
  const normalized = raw.replace(/\r\n/g, '\n');

  // 1. Extract fenced code blocks before escaping/block parsing
  const codeBlocks: string[] = [];
  const withPlaceholders = normalized.replace(/```([a-zA-Z0-9_+-]*)\n?([\s\S]*?)```/g, (_m, lang: string, body: string) => {
    const cleanLang = (lang || 'text').trim().toLowerCase();
    const cleanBody = body.replace(/\n$/, '');
    const escapedBody = escapeHtml(cleanBody);
    const blockHtml = `<div class="md-code-block"><div class="md-code-header"><span class="md-code-lang">${escapeHtml(cleanLang)}</span><button type="button" class="md-copy-btn" data-copy-code="1">Copy</button></div><pre class="md-pre"><code>${escapedBody}</code></pre></div>`;
    const idx = codeBlocks.push(blockHtml) - 1;
    return `\n\n\u0000BLOCK${idx}\u0000\n\n`;
  });

  const lines = withPlaceholders.split('\n');
  const out: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const rawLine = lines[i]!;
    const trimmed = rawLine.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Code block placeholder
    const blockMatch = trimmed.match(/^\u0000BLOCK(\d+)\u0000$/);
    if (blockMatch) {
      out.push(codeBlocks[Number(blockMatch[1])] ?? '');
      i += 1;
      continue;
    }

    // Horizontal rule
    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      out.push('<hr class="md-hr" />');
      i += 1;
      continue;
    }

    // Heading (# .. ####)
    const headingMatch = rawLine.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1]!.length;
      const text = renderInline(escapeHtml(headingMatch[2]!.trim()));
      out.push(`<h${level} class="md-heading md-h${level}">${text}</h${level}>`);
      i += 1;
      continue;
    }

    // GFM Table
    if (rawLine.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]!)) {
      const headers = parseTableCells(rawLine);
      const aligns = getColumnAlignments(lines[i + 1]!);
      i += 2;
      const bodyRows: string[][] = [];
      while (i < lines.length && lines[i]!.trim() && lines[i]!.includes('|')) {
        bodyRows.push(parseTableCells(lines[i]!));
        i += 1;
      }
      const thHtml = headers
        .map((h, idx) => `<th style="text-align:${aligns[idx] ?? 'left'}">${renderInline(escapeHtml(h))}</th>`)
        .join('');
      const trHtml = bodyRows
        .map(
          (row) =>
            `<tr>${headers
              .map(
                (_h, idx) =>
                  `<td style="text-align:${aligns[idx] ?? 'left'}">${renderInline(escapeHtml(row[idx] ?? ''))}</td>`,
              )
              .join('')}</tr>`,
        )
        .join('');
      out.push(`<div class="md-table-wrap"><table class="md-table"><thead><tr>${thHtml}</tr></thead><tbody>${trHtml}</tbody></table></div>`);
      continue;
    }

    // Blockquote
    if (/^\s*>\s?/.test(rawLine)) {
      const qLines: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i]!)) {
        qLines.push(lines[i]!.replace(/^\s*>\s?/, ''));
        i += 1;
      }
      out.push(`<blockquote class="md-blockquote">${renderInline(escapeHtml(qLines.join('\n'))).replace(/\n/g, '<br/>')}</blockquote>`);
      continue;
    }

    // Unordered or task list
    if (/^\s*[-*]\s+/.test(rawLine)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i]!)) {
        const content = lines[i]!.replace(/^\s*[-*]\s+/, '');
        const taskMatch = content.match(/^\[([ xX])\]\s+(.+)$/);
        if (taskMatch) {
          const checked = taskMatch[1]!.toLowerCase() === 'x';
          items.push(
            `<li class="md-task-item"><input type="checkbox" disabled${checked ? ' checked' : ''} /> <span>${renderInline(escapeHtml(taskMatch[2]!))}</span></li>`,
          );
        } else {
          items.push(`<li>${renderInline(escapeHtml(content))}</li>`);
        }
        i += 1;
      }
      out.push(`<ul class="md-ul">${items.join('')}</ul>`);
      continue;
    }

    // Ordered list
    if (/^\s*\d+[.)]\s+/.test(rawLine)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i]!)) {
        const content = lines[i]!.replace(/^\s*\d+[.)]\s+/, '');
        items.push(`<li>${renderInline(escapeHtml(content))}</li>`);
        i += 1;
      }
      out.push(`<ol class="md-ol">${items.join('')}</ol>`);
      continue;
    }

    // Paragraph (consume contiguous plain lines until blank or block starter)
    const pLines: string[] = [];
    while (
      i < lines.length &&
      lines[i]!.trim() &&
      !/^\u0000BLOCK\d+\u0000$/.test(lines[i]!.trim()) &&
      !/^(#{1,4})\s+/.test(lines[i]!) &&
      !/^\s*>\s?/.test(lines[i]!) &&
      !/^\s*[-*]\s+/.test(lines[i]!) &&
      !/^\s*\d+[.)]\s+/.test(lines[i]!) &&
      !/^(?:-{3,}|\*{3,}|_{3,})$/.test(lines[i]!.trim()) &&
      !(lines[i]!.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]!))
    ) {
      pLines.push(lines[i]!);
      i += 1;
    }
    if (pLines.length > 0) {
      out.push(`<p class="md-p">${renderInline(escapeHtml(pLines.join('\n'))).replace(/\n/g, '<br/>')}</p>`);
    } else {
      i += 1;
    }
  }

  return out.join('\n');
}
