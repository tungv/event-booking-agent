import { LegalPage } from "@/components/legal";
export const metadata = { title: "Privacy policy" };
export default function Privacy() {
  return (
    <LegalPage
      title={metadata.title}
      intro="Doorlist helps you find events and manage bookings. This policy explains what we collect, who can see it and how to ask us to change or delete it."
      sections={[
        [
          "Your sign-in information",
          "Clerk manages sign-in and uses cookies to keep your session active. If you choose Google or GitHub, we request your account identifier, email address and basic profile, which can include your name and picture. We use this information to authenticate you, connect you to your store accounts and show your profile. We do not request access to your Gmail messages or GitHub repositories.",
        ],
        [
          "Bookings and store access",
          "We store your name, email, store roles, booking details, changes and any notes you provide. Authorized staff at the relevant store can use these details to manage attendance, bookings and refunds. Event descriptions, host information and images published by stores are public.",
        ],
        [
          "Payments",
          "For events with Shopify checkout, Shopify and the store process payment. Doorlist exchanges order and booking information with Shopify and keeps payment references, amounts and status to reconcile bookings and refunds. Enter card details only at checkout.",
        ],
        [
          "Optional AI assistants",
          "If you use an assistant, we send your messages and relevant account, event or booking information through Vercel AI Gateway to the AI provider to answer questions and carry out requests. Avoid sharing sensitive information. Store owners cannot open your private chats through their store dashboard.",
        ],
        [
          "Storage and retention",
          "We use Vercel for hosting and media, Neon for database storage and Clerk for accounts. Our daily cleanup removes saved chats after 90 days of inactivity. Separate activity records remain for troubleshooting. Platform operators can review these records. We mask common personal details, but some information may remain. Account, booking and payment records can remain after an event for support, reconciliation and dispute handling.",
        ],
        [
          "Your choices",
          "You can revoke Doorlist access in your Google or GitHub account settings. Revoking access does not erase past bookings. Email us from your account address to request access, correction or deletion, including deletion of Google account data. We may need to verify your identity and retain records needed to resolve disputes or meet legal obligations. Contact the store about records it holds separately.",
        ],
      ]}
    />
  );
}
