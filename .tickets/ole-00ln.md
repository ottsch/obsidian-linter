---
id: ole-00ln
status: closed
deps: []
links: []
created: 2026-12-28T01:33:12Z
type: bug
priority: 1
assignee: Hannes Diedrich
tags: [yaml, frontmatter]
---
# yaml: expand flow-mapping frontmatter before rules insert keys

Rules edit frontmatter as lines, so a note whose frontmatter is a flow mapping comes out broken: `{}` gets createdAt appended below it (invalid YAML), and `{tags: [x]}` is pushed into the body. The Vault pre-commit hook hit it on Portfolio/Aromapedia/Materials/Farnesene N° 808.md.

## Acceptance Criteria

Flow-mapping frontmatter is written as block YAML with the same values before any YAML rule runs, in full lint and the timestamp-only path; second pass is byte-identical; unparseable frontmatter and {{template}} placeholders are not rewritten; notes are untouched when no YAML rule is enabled.

