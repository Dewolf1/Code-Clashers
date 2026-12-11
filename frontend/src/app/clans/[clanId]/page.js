import CompetitiveProfile from "@/components/CompetitiveProfile";

export default async function ClanProfilePage({ params }) {
  const { clanId } = await params;
  return <CompetitiveProfile key={clanId} identity={clanId} clan />;
}
