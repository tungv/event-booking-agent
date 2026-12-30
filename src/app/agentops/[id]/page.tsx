import { Workspace } from "../workspace";
export default function ConversationPage({
  params,
  searchParams,
}: PageProps<"/agentops/[id]">) {
  return <Workspace params={params} searchParams={searchParams} />;
}
