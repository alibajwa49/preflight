import { questionsFor } from "../../card/check-b.ts";
import { Questions } from "./questions.tsx";

export default async function Page({ searchParams }: { searchParams: Promise<{ group?: string | string[] }> }) {
  const { group } = await searchParams;
  return (
    <>
      <header>
        <h1>Six requests</h1>
        <p>Imagine this is your shop. An AI assistant asks for each change below. Everything here is made up.</p>
      </header>
      <main className="check">
        {group === "1" || group === "2" ? <Questions questions={questionsFor(group)} /> : (
          <p>Open this page with <a href="/check-b?group=1">group 1</a> or <a href="/check-b?group=2">group 2</a>.</p>
        )}
      </main>
    </>
  );
}
