// Put the stub below the body when they don't fit side by side.
export const ticketStyles =
  "grid grid-cols-1 grid-rows-[1fr_auto] drop-shadow-[0_1px_1px_rgb(24_26_33/0.1)] @min-[36.001rem]:grid-cols-[minmax(0,1fr)_10.5rem] @min-[36.001rem]:grid-rows-none";
export const ticketBody =
  "rounded-xl bg-card [mask:var(--stacked-body)] @min-[36.001rem]:[mask:var(--side-body)]";
export const ticketStub =
  "relative rounded-xl bg-card [mask:var(--stacked-stub)] before:absolute before:inset-x-3.5 before:top-0 before:border-t-2 before:border-dashed before:border-line @min-[36.001rem]:[mask:var(--side-stub)] @min-[36.001rem]:before:inset-y-3.5 @min-[36.001rem]:before:right-auto @min-[36.001rem]:before:left-0 @min-[36.001rem]:before:border-t-0 @min-[36.001rem]:before:border-l-2";
