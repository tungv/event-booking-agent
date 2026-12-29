import {
  GridListAction,
  GridListCell,
  GridListRow,
  GridListRowHeader,
} from "@tungv/ui-sdk-grid-list";
import { Suspense } from "react";
import { ActionForm, SubmitButton } from "@/components/form";
import { Blocks } from "@/components/skeleton";
import { StaffGrid } from "@/components/staff-grid";
import { StaffListBoundary } from "@/components/staff-list-boundary";
import { listAccounts } from "@/data/accounts";
import { accountRole } from "@/db/schema";
import { formatDate } from "@/lib/format";
import { requireStaff } from "@/lib/session";
import { staffListView } from "@/lib/staff-list";
import { setRoleAction } from "../actions";

type Props = PageProps<"/s/[store]/admin/accounts">;

export default function AccountsPage(props: Props) {
  return (
    <>
      <h1 className="font-display text-3xl font-bold tracking-tight">
        Accounts
      </h1>
      <p className="mt-2 max-w-prose text-soft">
        Everyone who has an account in this store. Someone joins by booking or
        asking the assistant for help; an owner can then make them staff.
      </p>
      <div className="mt-6">
        <StaffListBoundary name="accounts">
          <Suspense fallback={<Blocks count={4} height="h-16" />}>
            <Accounts {...props} />
          </Suspense>
        </StaffListBoundary>
      </div>
    </>
  );
}

const names = { owner: "Owner", staff: "Staff", customer: "Customer" };

async function Accounts({ params, searchParams }: Props) {
  const { store: slug } = await params;
  const { store, tenant, isOwner } = await requireStaff(slug);
  const view = staffListView(
    await searchParams,
    ["role", "name", "bookings", "created"],
    accountRole.enumValues,
    "role",
  );
  const accounts = await listAccounts(tenant, view);
  return (
    <StaffGrid
      view={view}
      count={accounts[0]?.matchCount ?? 0}
      noun="account"
      placeholder="Search names or emails"
      filterKey="role"
      filters={{ "": "All roles", ...names }}
      columns={{ name: "Account", bookings: "Bookings", role: "Role" }}
      layout="grid-cols-[minmax(0,1fr)_auto_auto] @lg:grid-cols-[minmax(0,1fr)_auto_minmax(6rem,auto)]"
      created
      empty="No accounts yet."
    >
      {accounts.map((account) => (
        <GridListRow
          key={account.id}
          value={account.id}
          className="scroll-my-16 gap-y-2 px-4 py-4"
        >
          <GridListRowHeader className="col-span-full min-w-0 wrap-anywhere @2xl:col-span-1">
            <p className="font-medium">
              {account.name || account.email || "Unnamed account"}
              {account.userId === tenant.userId && (
                <span className="font-normal text-soft"> (you)</span>
              )}
            </p>
            <p className="text-sm text-soft">
              {account.email && `${account.email} · `}
              joined {formatDate(account.createdAt, store.timezone)}
            </p>
          </GridListRowHeader>
          <GridListCell className="col-span-full text-sm tabular-nums @2xl:col-span-1">
            {account.bookings}{" "}
            <span className="@2xl:sr-only">
              {account.bookings === 1 ? "booking" : "bookings"}
            </span>
          </GridListCell>
          <GridListCell className="col-span-full @2xl:col-span-1">
            {isOwner ? (
              <ActionForm
                action={setRoleAction.bind(null, slug, account.id)}
                className="flex flex-wrap items-center gap-2"
              >
                <GridListAction
                  render={
                    <select
                      key={account.role}
                      name="role"
                      defaultValue={account.role}
                      aria-label={`Role of ${account.name || account.email || "this account"}`}
                      className="field w-auto py-1 text-sm"
                    >
                      {accountRole.enumValues.map((role) => (
                        <option key={role} value={role}>
                          {names[role]}
                        </option>
                      ))}
                    </select>
                  }
                />
                <SubmitButton grid className="btn btn-small" pending="Saving…">
                  Save role
                </SubmitButton>
              </ActionForm>
            ) : (
              <span className="text-sm">{names[account.role]}</span>
            )}
          </GridListCell>
        </GridListRow>
      ))}
    </StaffGrid>
  );
}
