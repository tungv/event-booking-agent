[← Reviewer guide](../reviewer-guide.md)

# Grid list UX

In [design mode](../reviewer-guide.md#design-mode), open [Events as the store owner](http://localhost:3000/s/saigon-supper-club/admin/events?as=owner). Try reviewing rows without a mouse.

- **Keyboard navigation.** Tab into the grid. Move between rows with ↑ and ↓, then reach actions with ← and →.
- **Sorting.** Select a sortable heading. The arrow updates immediately while Postgres sorts across the full result set. A pending indicator communicates the delay.
- **Return to a view.** Search, sort and reload. The URL preserves the view. A new filter starts on page one. When paging, focus returns to the start of the list.
- **Recover from errors.** A failed list can be retried while keeping the search and filters.

![Staff grid with row controls](../images/staff-grid.png)

In [AgentOps conversations](http://localhost:3000/agentops?as=operator&view=problems), the selected row scrolls into view without resetting the whole page. Focus a run button and use ← or → to choose a run, then Enter to jump to its heading.

## A filtered row still belongs to its group

A customer books two dates together. Staff search by the reference for the first date and see only one matching row. Should the interface still offer an action for later dates?

Yes. The search changes which rows staff see. It does not change which bookings belong together. The [booking queue test](../../tests/staff-lists.test.ts#L33) searches each reference separately and checks that only the earlier booking reports a later date. Computing that flag from the visible rows would silently remove a valid action.

## Small details to look for

- **Consistent paging.** [Sorting tests](../../tests/staff-lists.test.ts#L97) use the record ID to break ties. Equal display values still have a predictable order.
- **Focus after navigation.** In the [shared grid](../../src/components/staff-grid.tsx#L98), compare a page change with a sort change. The effect moves focus when the page number changes. [Session selection](../../src/app/agentops/session-grid.tsx) instead scrolls the current row just far enough to reveal it.
- **Recovery.** The [list error boundary](../../src/components/staff-list-boundary.tsx) retries the failed section at the same URL. Staff can resume the search without reconstructing it.

The query tests verify ordering and group membership. Use the keyboard walkthrough above to assess focus, scrolling and the [run navigator](../../src/app/agentops/run-navigation.tsx) in a browser.
