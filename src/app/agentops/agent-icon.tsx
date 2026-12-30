import { Calendar03Icon, Message01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import type { AgentName } from "@/db/schema";

export function AgentIcon({ agent }: { agent: AgentName }) {
  return (
    <HugeiconsIcon
      icon={agent === "support" ? Message01Icon : Calendar03Icon}
      size={15}
      aria-hidden="true"
      className="shrink-0"
    />
  );
}
