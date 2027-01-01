import { headers } from "next/headers";
import { refuse } from "../web/session.ts";
import { getStore } from "../web/store.ts";
import { loadView } from "../web/view.ts";
import { Dashboard } from "./dashboard.tsx";

export default async function Page() {
  const refusal = refuse(await headers(), "read");
  if (!refusal) return <Dashboard initial={loadView(getStore())} />;
  return (
    <main className="signed-out">
      <h1>Preflight</h1>
      <p>{refusal.message}</p>
      <p>Each sign-in link is printed in the terminal and works once.</p>
    </main>
  );
}
