import { Suspense } from "react";
import { ActionForm, SubmitButton } from "@/components/form";
import { Blocks } from "@/components/skeleton";
import { listAccounts } from "@/data/accounts";
import { accountRole } from "@/db/schema";
import { formatDate } from "@/lib/format";
import { requireStaff } from "@/lib/session";
import { setRoleAction } from "../actions";

type Props = PageProps<"/s/[store]/admin/accounts">;

export default function AccountsPage({ params }: Props) {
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
        <Suspense fallback={<Blocks count={4} height="h-16" />}>
          <Accounts params={params} />
        </Suspense>
      </div>
    </>
  );
}

const names = { owner: "Owner", staff: "Staff", customer: "Customer" };

async function Accounts({ params }: Pick<Props, "params">) {
  const { store: slug } = await params;
  const { store, tenant, isOwner } = await requireStaff(slug);
  const accounts = await listAccounts(tenant);
  return (
    <ul className="panel divide-y divide-line">
      {accounts.map((account) => (
        <li
          key={account.id}
          className="flex flex-wrap items-center gap-x-6 gap-y-3 px-5 py-4"
        >
          <div className="min-w-0 flex-1 basis-64">
            <p className="font-medium">
              {account.name || account.email || "Unnamed account"}
              {account.userId === tenant.userId && (
                <span className="font-normal text-soft"> (you)</span>
              )}
            </p>
            <p className="truncate text-sm text-soft">
              {account.email && `${account.email} · `}
              {account.bookings}{" "}
              {account.bookings === 1 ? "booking" : "bookings"} · joined{" "}
              {formatDate(account.createdAt, store.timezone)}
            </p>
          </div>
          {isOwner ? (
            <ActionForm
              action={setRoleAction.bind(null, slug, account.id)}
              className="flex flex-wrap items-center gap-2"
            >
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
              <SubmitButton className="btn btn-small" pending="Saving…">
                Save role
              </SubmitButton>
            </ActionForm>
          ) : (
            <span className="text-sm">{names[account.role]}</span>
          )}
        </li>
      ))}
    </ul>
  );
}
