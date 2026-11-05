# Variables Layout Specification
**Status:** Final contract for the variables layout. | **Version:** 1.0.0 | **Last modified:** 2026-11-05

## Contract

- Filter display rows case-insensitively in layout JavaScript using independent overlay state.
- A clone of a built-in layout retains the data dependencies needed by its copied templates and calculations under its new ID. A clone of **Entropia Flow Variables** receives live `streamVariables` in the Definition and overlay; legacy copies retain `variableRows`. Values refresh with stream data, including when the Definition is open without its overlay. Do not overwrite user-defined fields or expose built-in-specific data to unrelated layouts. Cover cloning from management and the read-only Definition, independently opened source and clone windows, live updates, an empty dataset, and genuinely unavailable data.

## Related specs

- [Stream layouts](stream-layout.md)
