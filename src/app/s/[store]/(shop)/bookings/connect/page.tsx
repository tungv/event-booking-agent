import { ConnectionPage } from "./connection-page";
export const metadata = { title: "Connect Claude" };
export default function Page({
  params,
}: PageProps<"/s/[store]/bookings/connect">) {
  return <ConnectionPage params={params} />;
}
