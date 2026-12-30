"use client";

import {
  GridList,
  GridListAction,
  GridListBody,
  GridListCell,
  GridListColumnHeader,
  GridListContent,
  GridListHeader,
  GridListHeaderRow,
  GridListRow,
  GridListRowHeader,
} from "@tungv/ui-sdk-grid-list";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { RunBadge } from "@/components/status";
import type { ConversationSummary } from "@/data/traces";
import { AgentIcon } from "./agent-icon";

type Row = Pick<
  ConversationSummary,
  "reason" | "agent" | "opening" | "id" | "runs" | "problems" | "status"
> & { group: string; href: string; store: string; time: string };

export function SessionGrid({
  rows,
  selected,
}: {
  rows: Row[];
  selected?: string;
}) {
  const router = useRouter();
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!selected) return;
    list.current
      ?.querySelector('[aria-current="page"]')
      ?.scrollIntoView({ block: "nearest" });
  }, [selected]);
  return (
    <div
      ref={list}
      className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
    >
      <GridList
        className="[--gl-ring:var(--color-curtain)]"
        onAction={(id) => {
          const row = rows.find((r) => r.id === id);
          if (row) router.push(row.href, { scroll: false });
        }}
      >
        <GridListContent
          aria-label="Conversation sessions"
          className="grid-cols-[minmax(0,1fr)]"
        >
          <GridListBody>
            {rows.map((r, i) => (
              <GridListRow
                value={r.id}
                key={r.id}
                className="relative border-b border-line"
              >
                <GridListRowHeader className="min-w-0">
                  {r.group !== rows[i - 1]?.group && (
                    <div className="border-b border-line bg-paper px-3 py-1 text-xs font-medium text-soft">
                      {r.group}
                    </div>
                  )}
                  <GridListAction
                    render={
                      <Link href={r.href} prefetch={false} scroll={false} />
                    }
                    aria-current={selected === r.id ? "page" : undefined}
                    className="block border-l-[3px] border-transparent px-3 py-2.5 text-left hover:bg-paper aria-[current=page]:border-curtain aria-[current=page]:bg-curtain-wash"
                  >
                    <span className="flex items-center gap-2 text-xs text-soft">
                      <AgentIcon agent={r.agent} />
                      <span className="truncate font-medium">
                        {r.store ||
                          (r.agent === "support" ? "Customer" : "Staff")}
                      </span>
                      <span className="ml-auto shrink-0 tabular-nums">
                        {r.time}
                      </span>
                    </span>
                    <span className="my-1 line-clamp-2 text-[13px] leading-[1.125rem] font-semibold wrap-anywhere">
                      {r.opening || "No message"}
                    </span>
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-soft">
                      <span className="font-mono">#{r.id.slice(0, 8)}</span>
                      <span>
                        {r.store &&
                          (r.agent === "support" ? "Customer · " : "Staff · ")}
                        {r.runs} {r.runs === 1 ? "run" : "runs"}
                      </span>
                      <span className="ml-auto [&>span]:px-1.5 [&>span]:text-[11px]">
                        <RunBadge status={r.status} />
                      </span>
                    </span>
                    {r.problems > 0 && (
                      <span
                        className="mt-1 block truncate text-xs text-fault"
                        title={r.reason ?? undefined}
                      >
                        {r.reason || "Run failed"}
                      </span>
                    )}
                  </GridListAction>
                </GridListRowHeader>
              </GridListRow>
            ))}
          </GridListBody>
        </GridListContent>
      </GridList>
    </div>
  );
}

type ToolRow = {
  id: string;
  name: string;
  approval: boolean;
  href: string;
  calls: string;
  refused: string;
  failed: string;
  median: string;
};
export function ToolGrid({ rows }: { rows: ToolRow[] }) {
  const router = useRouter();
  return (
    <GridList
      onAction={(id) => {
        const row = rows.find((r) => r.id === id);
        if (row) router.push(row.href);
      }}
    >
      <GridListContent
        aria-label="Tool performance"
        className="min-w-[32rem] grid-cols-[minmax(0,1fr)_repeat(3,4.5rem)_6rem] text-right text-[13px] tabular-nums"
      >
        <GridListHeader>
          <GridListHeaderRow className="bg-paper text-xs font-medium text-soft [&>*]:p-2.5">
            {["Tool", "Calls", "Refused", "Failed", "Median"].map((title) => (
              <GridListColumnHeader key={title} className="first:text-left">
                {title}
              </GridListColumnHeader>
            ))}
          </GridListHeaderRow>
        </GridListHeader>
        <GridListBody>
          {rows.map((row) => (
            <GridListRow
              key={row.id}
              value={row.id}
              className="relative border-t border-line hover:bg-paper [&>*]:p-2.5"
            >
              <GridListRowHeader className="text-left">
                <GridListAction
                  render={<Link href={row.href} prefetch={false} />}
                  className="font-medium text-curtain after:absolute after:inset-0"
                >
                  {row.name} {row.approval && "· Approval"} ↗
                </GridListAction>
              </GridListRowHeader>
              <GridListCell>{row.calls}</GridListCell>
              <GridListCell>{row.refused}</GridListCell>
              <GridListCell
                className={row.failed !== "0" ? "font-semibold text-fault" : ""}
              >
                {row.failed}
              </GridListCell>
              <GridListCell>{row.median}</GridListCell>
            </GridListRow>
          ))}
        </GridListBody>
      </GridListContent>
    </GridList>
  );
}
