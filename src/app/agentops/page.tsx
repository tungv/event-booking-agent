import { Workspace } from "./workspace";
export default function AgentOpsPage({ searchParams }: PageProps<"/agentops">) {
  return <Workspace searchParams={searchParams} />;
}
