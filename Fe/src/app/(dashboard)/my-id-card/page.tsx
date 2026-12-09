import type { Metadata } from "next";
import { IdCardService, UserService } from "@esperance/ba";
import { requireServiceContext } from "@/lib/supabase/server";
import { MyIdCardView } from "@/features/hr/my-id-card-view";

export const metadata: Metadata = { title: "My Digital ID Card" };
export const dynamic = "force-dynamic";

export default async function MyIdCardPage() {
  const ctx = await requireServiceContext({ requiredAction: "id_card:generate" });

  const [profile, cards] = await Promise.all([
    UserService.getEmployeeProfile(ctx, ctx.actor.userId),
    IdCardService.listCards(ctx, ctx.actor.userId)
  ]);

  return (
    <MyIdCardView
      profile={profile as Record<string, unknown>}
      cards={cards as Array<Record<string, unknown>>}
    />
  );
}
