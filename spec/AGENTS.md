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

Prefer tables and lists over prose when possible.
Treat enumerations in prose as a signal to use a table or list.

## Example

```markdown
# Inventory History Specification
**Status:** Final contract for the inventory history stream variable. | **Version:** 1.0.0 | **Last modified:** 2026-10-31

## Contract

The stream exposes inventory snapshots in chronological order.

## Related specs

- [Stream specification](stream.md)
```
