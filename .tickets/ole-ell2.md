---
id: ole-ell2
status: closed
deps: []
links: []
created: 2026-12-28T02:15:41Z
type: bug
priority: 1
assignee: Hannes Diedrich
tags: [yaml, arrays, comments]
---
# yaml arrays: leave arrays that hold comments as written

The rules that rewrite arrays split them as text, so a comment ends up inside an item: `aliases: [x, y] # why` becomes `[x, y] # why]` and a `- x # why` item becomes `[x # why, y]`, which is invalid YAML. format-tags-in-yaml strips the `#` of a comment on a tags line, so the next rule fails and the note stays unlinted.

## Acceptance Criteria

dedupe, sort and format array rules, move-tags-to-yaml and yaml-title-alias leave an array holding a comment untouched and still handle the other keys; format-tags-in-yaml keeps comments and still strips tag hashes; a comment below an array that belongs to the next key does not stop formatting; second pass is byte-identical.

