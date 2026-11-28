---
id: ole-d6sf
status: closed
deps: []
links: []
created: 2026-11-28T13:30:16Z
type: bug
priority: 1
assignee: Hannes Diedrich
tags: [yaml, arrays]
---
# yaml arrays: convert block-scalar list items before writing a single-line array

splitValueIfSingleOrMultilineArray returns each multi-line array item as raw YAML text, so a block-scalar item (`- >-` or `- |-` with indented continuation lines) is wrapped in brackets as-is when dedupe-yaml-array-values or format-yaml-arrays writes a single-line array: `aliases: [|-\n    first\n    second]`, which no YAML parser accepts. The Vault pre-commit hook hit it on Portfolio/Aromapedia/Materials/Javanol.md (Vault 138575796). Found under ekku ekk-omkm; aromapedia aro-dtr9 stopped folding long strings on its side, but multi-line values remain.

## Acceptance Criteria

Block-scalar and multi-line plain items become one-line quoted scalars with the same value; single-line output parses back to the original array; second pass is byte-identical.


## Notes

**2026-11-28T13:35:29Z**

First attempt rewrote multi-line items as one-line double-quoted scalars; CodeRabbit found it dropped anchors, broke on escaped quotes in the flow tokenizer on the next pass, turned \n into a literal backslash when multi-line output removes quotes, still wrapped past doubleQuotedMinMultiLineLength, and misread explicit indentation indicators parsed out of context. Replaced with: formatYamlArrayValue writes any array holding a multi-line item as a multi-line array with the items as written, whatever the configured style. The item text is never reinterpreted, so values, anchors and indicators survive and the second pass is byte-identical; only arrays with such an item lose the single-line style.

**2026-11-28T13:39:16Z**

Second review (2 minor): the fallback skipped numeric-alias escaping for single-line siblings (moved after the escaping step), and block-scalar items from a sequence not at two spaces kept their old continuation indent, changing explicit-indicator values (the splitter now shifts continuation lines with the dash). Both covered by the four-space |2- + 123 test.
