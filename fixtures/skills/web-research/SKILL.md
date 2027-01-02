---
name: web-research
description: Check original papers, official records, APIs and documentation. 문헌 검색, 출처 대조, 인용 검증, 공식 문서.
---

# Web Research & Citation Workflow

Use this skill for source-sensitive claims and time-sensitive research. For a multi-source paper, combine it with methodology.research-synthesis.

## Guidelines

1. **Check Policy**:
   - Check the user's disclosure limits and the current session's actual tool list. Local sandbox networking and hosted `builtin.web_search` have separate permissions. Respect an offline-only brief. Never send private notes, user files or identifiers in a query.
2. **Prefer Primary Sources**:
   - Start with the original research paper or dataset for a scientific claim, and official documentation, RFCs or vendor releases for software. Search for a correction, contrary result or changed assumption. Group reports that reuse the same evidence.
3. **Evidence & Attribution**:
   - Record which claim each URL supports. Check title, author, year and identifier against a reliable record. Distinguish inspected text, metadata, returned summaries and recalled leads. A list of links alone does not establish access to the article. Never invent page numbers or quotations. When the tool supplies a receiptId, use it with the one-based position of the exact URL in sources. If only a summary came back, record summary only. Preserve the publication and locator independently of the receipt.
4. **Check applicability**
   - Match the installed version and target platform. Check deprecations and migration dates against the provider's release record. A published feature still needs local permission, an available runtime and a successful probe. Never submit credentials, private project files or session logs to search.
