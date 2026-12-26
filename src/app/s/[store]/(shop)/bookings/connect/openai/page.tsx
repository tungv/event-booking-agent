import { ConnectionPage } from "../connection-page";
export const metadata = { title: "Connect OpenAI" };
export default function Page({
  params,
}: PageProps<"/s/[store]/bookings/connect/openai">) {
  return <ConnectionPage params={params} openai />;
}
