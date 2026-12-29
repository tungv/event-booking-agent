"use client";

import {
  ArrowRight01Icon,
  Calendar03Icon,
  Cancel01Icon,
  User03Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  GridListAction,
  GridListRow,
  GridListRowHeader,
} from "@tungv/ui-sdk-grid-list";
import {
  Drawer,
  DrawerBackdrop,
  DrawerClose,
  DrawerContent,
  DrawerTitle,
  DrawerTrigger,
} from "@ui-sdk/react/drawer";
import { type ReactNode, useState } from "react";
import { BookingReference } from "@/components/booking-reference";

export function BookingCard({
  id,
  children,
  customer,
  email,
  reference,
  event,
  session,
  date,
  seats,
  total,
  details,
}: {
  id: string;
  children: ReactNode;
  customer: string;
  email?: string | null;
  reference: string;
  event: string;
  session: string;
  date: string;
  seats: string;
  total?: string;
  details: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Drawer side="right" preventEdgeSwipe open={open} onOpenChange={setOpen}>
      <GridListRow
        value={id}
        className="cursor-pointer scroll-my-16 items-start gap-y-2 px-4 pt-3 wrap-anywhere"
        onClick={(event) => {
          const target = event.target;
          if (
            !(target instanceof Element) ||
            !event.currentTarget.contains(target)
          )
            return;
          if (
            target.closest(
              "button, a, input, label, select, textarea, [role=menuitem]",
            )
          )
            return;
          if (!window.getSelection()?.isCollapsed) return;
          setOpen(true);
        }}
        onKeyDown={(event) => {
          if (
            event.target === event.currentTarget &&
            (event.key === "Enter" || event.key === " ")
          ) {
            event.preventDefault();
            if (!event.repeat) setOpen(true);
          }
        }}
      >
        <GridListRowHeader className="min-w-0">
          <div className="flex items-center gap-2">
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="flex items-center gap-2">
                <HugeiconsIcon
                  icon={Calendar03Icon}
                  size={16}
                  aria-hidden="true"
                  className="shrink-0 text-soft"
                />
                <h2 className="truncate font-semibold">{event}</h2>
                <span className="ml-auto shrink-0 text-sm text-soft">
                  <span className="@lg:hidden">{date}</span>
                  <span className="hidden @lg:inline">{session}</span>
                </span>
              </div>
              <div className="flex items-center gap-2 text-sm text-soft">
                <HugeiconsIcon
                  icon={User03Icon}
                  size={16}
                  aria-hidden="true"
                  className="shrink-0"
                />
                <span className="truncate">{customer}</span>
                <span className="shrink-0 text-xs">
                  <BookingReference reference={reference} />
                </span>
                {email && (
                  <span className="hidden truncate @2xl:inline">{email}</span>
                )}
                <span className="ml-auto shrink-0 tabular-nums">
                  {seats}
                  {total && (
                    <span className="hidden @lg:inline"> · {total}</span>
                  )}
                </span>
              </div>
            </div>
            <GridListAction
              render={
                <DrawerTrigger
                  aria-label={`Booking details for ${customer}, ${reference}`}
                  className="-mr-2 grid size-8 shrink-0 place-items-center rounded-md border-0 bg-transparent shadow-none text-soft hover:bg-paper"
                >
                  <HugeiconsIcon
                    icon={ArrowRight01Icon}
                    size={18}
                    aria-hidden="true"
                  />
                </DrawerTrigger>
              }
            />
          </div>
        </GridListRowHeader>
        {children}
      </GridListRow>
      <DrawerBackdrop />
      <DrawerContent className="w-full max-w-md gap-0 p-0">
        <div className="flex items-center justify-between border-b border-line px-5 py-4">
          <DrawerTitle>Booking details</DrawerTitle>
          <DrawerClose
            aria-label="Close booking details"
            className="grid size-8 place-items-center rounded-md text-soft hover:bg-paper"
          >
            <HugeiconsIcon icon={Cancel01Icon} size={18} aria-hidden="true" />
          </DrawerClose>
        </div>
        <div className="min-h-0 overflow-y-auto px-5 pb-5 text-sm wrap-anywhere">
          <div className="space-y-1 py-5">
            <BookingReference reference={reference} />
            <h3 className="text-xl font-semibold">{event}</h3>
            <p>{session}</p>
          </div>
          {details}
        </div>
      </DrawerContent>
    </Drawer>
  );
}
