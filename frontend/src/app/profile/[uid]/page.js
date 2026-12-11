import CompetitiveProfile from "@/components/CompetitiveProfile";

export default async function UserProfilePage({ params }) {
  const { uid } = await params;
  return <CompetitiveProfile key={uid} identity={uid} />;
}
