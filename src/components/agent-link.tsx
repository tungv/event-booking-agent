import Link from "next/link";
import { buttonStyles } from "@/components/button";
import { Icon } from "@/components/icon";
import { getStoreContext } from "@/lib/session";

export async function AgentLink({
  params,
  admin = false,
}: {
  params: Promise<{ store: string }>;
  admin?: boolean;
}) {
  const { store } = await params;
  if (admin && (await getStoreContext(store)).membership?.role !== "owner")
    return null;
  return (
    <Link
      className={buttonStyles({ small: true })}
      href={`/s/${store}/bookings/connect${admin ? "#owner" : ""}`}
    >
      <Icon name="agent" className="size-4" />
      Connect your AI agent
    </Link>
  );
}
