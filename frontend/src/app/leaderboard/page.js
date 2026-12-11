import Rankings from "@/components/Rankings";

export default async function LeaderboardPage({ searchParams }) {
  const { view } = await searchParams;
  const clans = view !== "players";
  return <Rankings key={clans ? "clans" : "players"} clans={clans} />;
}
