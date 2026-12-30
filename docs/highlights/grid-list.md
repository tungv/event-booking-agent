[← Reviewer guide](../reviewer-guide.md)

# Grid list UX

In [design mode](../reviewer-guide.md#design-mode), open [Events as the store owner](http://localhost:3000/s/saigon-supper-club/admin/events?as=owner). Try reviewing rows without a mouse.

- **Keyboard navigation.** Tab into the grid. Move between rows with ↑ and ↓, then reach actions with ← and →.
- **Sorting.** Select a sortable heading. The arrow updates immediately while Postgres sorts across the full result set. A pending indicator communicates the delay.
- **Return to a view.** Search, sort and reload. The URL preserves the view. A new filter starts on page one. When paging, focus returns to the start of the list.
- **Recover from errors.** A failed list can be retried while keeping the search and filters.

![Staff grid with row controls](../images/staff-grid.png)

In [AgentOps conversations](http://localhost:3000/agentops?as=operator&view=problems), the selected row scrolls into view without resetting the whole page. Focus a run button and use ← or → to choose a run, then Enter to jump to its heading.

[Shared grid](../../src/components/staff-grid.tsx) · [List error boundary](../../src/components/staff-list-boundary.tsx) · [Session grid](../../src/app/agentops/session-grid.tsx) · [Run navigation](../../src/app/agentops/run-navigation.tsx)
