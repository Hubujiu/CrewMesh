# Ecosystem controls audit

Reference contact sheet reviewed: 07, 08, 12, 17, 80, 107–113, 122–126, 170–171, 248, 255, 268, 275, 278, 292, 370–374, 437–439, 443–451. Other provider-specific screenshots in 249–267, 269–274, 276–277, 279–291 and URL screenshots 440–442 have not been individually verified.

| Reference controls | Current behavior / limitation |
| --- | --- |
| 07–08, 125–126 market tabs, search, categories, details, install | Market offers an offline built-in catalog and the public SkillHub catalog. SkillHub provides categorized search, paging, ranking and real publisher, release, download, star and install metadata. The previewed release package can be installed to a space or bound to an Agent. Template details lead to Agent creation. |
| 12, 107–110 create, import, list, detail, edit | Space library supports search, creation, reading and editing owned skills. SKILL.md import reads simple name and description front matter and body into the editable form. ZIP import accepts one root or one-level SKILL.md and previews its editable fields; URL and runtime discovery are not implemented. |
| 122–124, 443–446 select and bind skills, usage | Agent settings select installed skills; library lists binding counts. Market installation can attach directly to an Agent. |
| 111–113, 17, 248 connector listing, detail, setup, bind, verify, disconnect | GitHub read-only MCP has setup, per-account environment token, protocol verification, binding and disconnect. Actual authentication and service availability require the user's credential and network and were not verified. Other providers have no live integration. |
| 170–171, 255 Jira/Linear connections | No live synchronization or OAuth. File-based Jira CSV and Linear CSV task imports are available. |
| 80 import/export | Space and file source selection, bounded preview and validation, duplicate skipping, confirmation and JSON/CSV export are implemented. Linear CSV requires Identifier and Title, accepts optional Description, Status, Priority and linear.app URL. |
| 370–374, 437–439 skill import options | Local SKILL.md file import works as above. ZIP import is bounded, in-memory and requires an explicit save. Runtime and URL imports remain unimplemented. |
| 447–451 run imported skill and inspect | Bound skill text is included in Agent instructions; execution depends on an available configured runtime. Reference-specific run and environment detail controls are not assessed here. |

Tests: `npm run typecheck` and `npm run test:ecosystem`. The latter uses mocked GitHub responses; it does not establish a live connection.
