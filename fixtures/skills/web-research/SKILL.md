---
name: web-research
description: Verify up-to-date APIs, SDKs, and documentation via live web search with source attribution.
---

# Web Research & Citation Workflow

Use this skill when up-to-date external documentation, release notes, or package APIs must be verified via `builtin.web_search`.

## Guidelines

1. **Check Policy**:
   - Confirm `builtin.web_search` is allowed for the active project before issuing external queries.
2. **Prefer Primary Sources**:
   - Prioritize official documentation, RFCs, and vendor repositories over secondary blogs.
3. **Evidence & Attribution**:
   - Summarize only verified findings from retrieved pages and record source URLs in your report.
4. **Check applicability**
   - Match the installed version and target platform. Check deprecations and migration dates against the provider's release record. A published feature still needs local permission, an available runtime and a successful probe. Never submit credentials, private project files or session logs to search.
