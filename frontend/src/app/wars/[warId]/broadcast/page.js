import WarBroadcast from "@/components/WarBroadcast";

export default async function BroadcastPage({ params, searchParams }) {
  const { warId } = await params;
  const { replay, event } = await searchParams;
  return <WarBroadcast key={warId} warId={warId} replay={replay === "1"} eventId={event} />;
}
