---
id: ole-j8z4
status: closed
deps: []
links: []
created: 2026-12-28T01:44:15Z
type: bug
priority: 2
assignee: Hannes Diedrich
tags: [yaml, frontmatter]
---
# yaml: keep comments, anchors and tags when expanding flow-mapping frontmatter

expandFlowFrontmatter (ole-00ln) leaves a flow mapping with fields alone when comments, anchors or tags sit between its keys and values, or when a comment precedes it, so timestamps still break those notes.

## Acceptance Criteria

Those mappings become valid block YAML with the same values; comments, anchors and tags survive; second pass is byte-identical.

