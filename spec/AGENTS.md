# Specification Writing Instructions

## Required Structure

Use the following structure when writing or updating a specification.

| Part | Rule |
| --- | --- |
| Title | Start with one H1. |
| Header | Put the Markdown Status, Version, and Last modified line immediately after the H1. Do not use YAML frontmatter. |
| Status | Say which final contract the document describes. |
| Version | Use semantic versioning, independent of application versions. Increment patch for clarifications, minor for compatible additions, and major for incompatible contract changes. |
| Date | Use `YYYY-MM-DD`. |
| Related specs | End the document with a related-specs list. |

## Writing Style

Keep specifications brief and simple. Include only necessary information. State each requirement once; refer to its authoritative section instead of repeating it.

Whenever you write or modify a specification, simplify the affected text before presenting it: use short, plain wording, remove unnecessary detail, and combine or remove repetition while preserving the complete intended behavior.

Use tables and lists, not prose.

- Keep `stream-layout.md` limited to behavior shared by layouts. Prefer each layout’s in-app specification as the authority for its behavior and presentation; do not duplicate those requirements in repository specs. Refer to the in-layout specification where needed.

## Open Questions Workflow

- Add a numbered **Open questions** section for unresolved decisions that affect implementation or acceptance. Keep questions specific and avoid duplicating them.
- Work through the questions with the user. Explain the existing behavior and offer a recommendation when useful; investigate technical facts before asking the user to decide.
- Record each decision in the appropriate specification section, remove the answered question, and renumber the remaining questions.
- Keep validation work that depends on a prototype or measurement in the relevant implementation or acceptance section when no user decision is needed yet.
- Remove the open questions section when all questions have been resolved. Keep related specs as the final section.

## Example

```markdown
# Inventory History Specification
**Status:** Final contract for the inventory history stream variable. | **Version:** 1.0.0 | **Last modified:** 2026-10-31

## Contract

The stream exposes inventory snapshots in chronological order.

## Related specs

- [Stream specification](stream.md)
```
