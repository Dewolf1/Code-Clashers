import { redirect } from "next/navigation";

export default async function ClanInvitePage({ searchParams }) {
  const { code } = await searchParams;
  redirect(typeof code === "string" ? `/clans?invite=${encodeURIComponent(code)}` : "/clans");
}
