import type { Metadata } from "next";
import { canPerform, HrOnboardingService, HRService, type CandidateStage } from "@esperance/ba";
import { requireServiceContext } from "@/lib/supabase/server";
import { firstParam, oneOf, parsePageParam, parsePageSizeParam } from "@/lib/list-params";
import { RecruitmentBoardView } from "@/features/hr/hr-views";

export const metadata: Metadata = { title: "Recruitment" };
export const dynamic = "force-dynamic";

const BOARD_PER_STAGE = 25;
const STAGES: readonly CandidateStage[] = ["applied", "screening", "interview", "offer", "joined", "rejected"];

export default async function HRPage({
  searchParams
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await requireServiceContext({
    requiredAction: "hiring:read",
    allowedRoles: ["admin", "hr"]
  });
  const params = await searchParams;
  const pageSize = parsePageSizeParam(params.psize);
  const view = firstParam(params.view) === "table" ? "table" : "kanban";
  const stage = oneOf(params.stage, STAGES);
  const search = firstParam(params.q);
  const archivedOnly = firstParam(params.archived) === "1";
  const interviewWhen = firstParam(params.iwhen) === "past" ? "past" : "upcoming";
  const canManage = canPerform(ctx.actor, "hiring:manage");

  const [openings, board, tablePage, interviews, departments] = await Promise.all([
    HRService.listJobOpenings(ctx),
    view === "kanban" && !archivedOnly ? HRService.getCandidateBoard(ctx, BOARD_PER_STAGE) : Promise.resolve(null),
    view === "table" || archivedOnly
      ? HRService.listCandidatesPage(ctx, { stage, search, archivedOnly, page: parsePageParam(params.page), pageSize })
      : Promise.resolve(null),
    HRService.listInterviewsPage(ctx, {
      when: interviewWhen,
      page: parsePageParam(params.ipage),
      pageSize: parsePageSizeParam(params.ipsize)
    }),
    HrOnboardingService.listDepartments(ctx).catch(() => [])
  ]);

  return (
    <RecruitmentBoardView
      view={archivedOnly ? "table" : view}
      openings={openings}
      departments={departments as Array<{ id: string; name: string }>}
      board={board}
      tablePage={tablePage}
      stageFilter={stage ?? "all"}
      archivedOnly={archivedOnly}
      search={search}
      interviews={interviews}
      interviewWhen={interviewWhen}
      canManage={canManage}
    />
  );
}
