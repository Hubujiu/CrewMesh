# Project control review

Reference images visually reviewed: **394**, **399**, **401** (`394-multiselect-field-create.png`, `399-multiselect-picker.png`, `401-multiselect-both.png`). Image names outside this list were not treated as visual evidence in this pass.

| Reference | Observed control | Implementation and verification |
| --- | --- | --- |
| 394 | Create a multi-select custom field with named options and optional default | Implemented in project/organization default field settings using one option per line and selectable defaults. Server validates options and defaults; `multi-select fields persist selections and enforce their options` covers defaults and invalid values. |
| 399 | Choose values for a task's multi-select field | Implemented as checkboxes in task create/edit form. Server rejects values outside the configured options. |
| 401 | More than one value can be selected and shown on the task | Implemented and stored as a string array; task detail renders the values, duplicate selections are removed, and an empty selection is retained. Team test covers persistence and clearing. |

The screenshots show colored options and direct editing within the task detail; the implementation currently uses uncolored options in the task edit form. Screenshot 394 also shows an optional field description, which this implementation does not provide. The test confirms backend behavior; it does not independently prove the rendered interface or visual equivalence.

Additional reference image visually reviewed: **104** (`104-estimates-settings.png`). It shows a space-level task-estimate selector in the disabled state; the closed selector does not establish the available scale choices.

| Reference | Observed control | Implementation and verification |
| --- | --- | --- |
| 104 | Enable or disable a task estimate scale for a space | Implemented administrator-only persisted setting, with disabled, linear, and Fibonacci choices. The two enabled scales are implementation choices, not claims about options visible in the reference. A team-store test verifies permissions, reopening, validation, changing scales, and retaining existing task estimates. |

Task creation and editing expose the enabled scale; existing estimates remain visible in task details and survive scale changes or disabling. Selection behavior in those task forms is an implementation choice; image 104 alone does not prove a task-side control. The isolated backend test does not establish visual equivalence.

Additional reference images visually reviewed: **549, 550, 551, 557**. Image 549 shows a field option picker; 550 shows no tasks after applying an unbound field value; 551 shows the task again after removing the filter; 557 shows the task matching after the field is bound and populated. Other images in 540–564 have not been visually reviewed in this pass.

Custom-field filtering now supports equality for scalar values and membership for a multi-select value, with field and task-type binding checked before matching. Saved views persist and validate the filter. An unavailable field/type binding or removed option produces no matches and displays a warning with a clear-filter action; it does not silently show all tasks. The product test covers saved/reopened filter values, matching a boolean and multi-select, rejected unbound/invalid values, and an unbound field yielding no match. The current control permits one custom field and one value at a time; the reference's option picker visually includes checkboxes, so multiple values in one condition remain a gap. Filtering the organization's shared field library across spaces is also not implemented by this change.
