import Link from "next/link";
import { samples } from "../../card/samples.ts";
import Loading from "../loading.tsx";
import { SampleCard } from "./sample-card.tsx";

export default async function Page({ searchParams }: { searchParams: Promise<{ sample?: string | string[] }> }) {
  const { sample: wanted } = await searchParams;
  const sample = samples.find(({ id }) => id === wanted) ?? samples[0];
  if (!sample) throw new Error("There are no samples");
  return (
    <>
      <header>
        <h1>Preflight</h1>
        <p>Sample requests from a made-up shop. Nothing you press here changes anything.</p>
      </header>
      <div className="page">
        <nav aria-label="Sample requests">
          <ul>
            {samples.map(({ id, name }) => (
              <li key={id}><Link href={`/samples?sample=${id}`} aria-current={id === sample.id ? "page" : undefined}>{name}</Link></li>
            ))}
          </ul>
        </nav>
        <main>
          {sample.screen === "loading" && <Loading />}
          {sample.screen === "empty" && <p className="quiet">Nothing needs your approval. New requests will appear here.</p>}
          {sample.screen === "card" && <SampleCard key={sample.id} status={sample.status} words={sample.words} />}
        </main>
      </div>
    </>
  );
}
