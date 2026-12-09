import { headers } from "next/headers";
import Link from "next/link";
import { IdCardService } from "@esperance/ba";
import { AlertTriangle, Ban, CheckCircle2, Clock, ShieldCheck } from "lucide-react";

export const dynamic = "force-dynamic";

const qrHits = new Map<string, number[]>();

function isQrRateLimited(ip: string): boolean {
  const now = Date.now();
  const hits = (qrHits.get(ip) ?? []).filter((t) => now - t < 60_000);
  if (hits.length >= 60) {
    qrHits.set(ip, hits);
    return true;
  }
  hits.push(now);
  qrHits.set(ip, hits);
  return false;
}

export default async function VerifyIdCardPage(props: { params: Promise<{ token: string }> }) {
  const { token } = await props.params;
  const h = await headers();
  const ip = h.get("cf-connecting-ip") || h.get("x-forwarded-for")?.split(",")[0]?.trim() || "anon";
  const blocked = isQrRateLimited(ip);

  const result = blocked
    ? {
        valid: false,
        status: "rate_limited",
        message: "Too many verification attempts. Please try again in a minute.",
        brandName: "Esperance",
        companyLegalName: "Esperance Tech Pvt. Ltd."
      }
    : await IdCardService.verifyQrTokenPublic(token);

  const isActive = result.valid && (result.status === "active" || result.status === "issued");
  const isRevoked = result.status === "revoked" || result.status === "superseded";

  return (
    <div className="min-h-screen bg-[#f5f5f0] dark:bg-[#0d0f0b] text-slate-900 dark:text-slate-100 flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#141711] shadow-xl overflow-hidden">
        <div className="bg-[#11130e] text-white px-6 py-4 flex items-center justify-between border-b-2 border-[#A3E635]">
          <div>
            <p className="text-[11px] font-mono uppercase tracking-[0.18em] text-[#A3E635]">Official Credential Check</p>
            <h1 className="text-lg font-bold tracking-tight mt-0.5">{result.brandName ?? "Esperance"} ID Verification</h1>
          </div>
          <ShieldCheck className="h-6 w-6 text-[#A3E635]" />
        </div>

        <div className="p-6 space-y-5">
          <div
            className={
              isActive
                ? "flex items-start gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-emerald-800 dark:text-emerald-300"
                : isRevoked
                  ? "flex items-start gap-3 rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-rose-800 dark:text-rose-300"
                  : "flex items-start gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-amber-800 dark:text-amber-300"
            }
          >
            {isActive ? (
              <CheckCircle2 className="h-5 w-5 shrink-0 mt-0.5" />
            ) : isRevoked ? (
              <Ban className="h-5 w-5 shrink-0 mt-0.5" />
            ) : result.status === "expired" ? (
              <Clock className="h-5 w-5 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5" />
            )}
            <div>
              <div className="text-xs font-mono uppercase tracking-wider font-semibold">
                Status: {String(result.status).replaceAll("_", " ")}
              </div>
              <p className="text-sm mt-1 leading-snug">{result.message}</p>
            </div>
          </div>

          {"employeeCode" in result && result.employeeCode ? (
            <dl className="grid grid-cols-2 gap-3 text-sm border-t border-black/10 dark:border-white/10 pt-4">
              <div>
                <dt className="text-[11px] font-mono uppercase text-slate-500">Employee ID</dt>
                <dd className="font-semibold font-mono">{result.employeeCode}</dd>
              </div>
              <div>
                <dt className="text-[11px] font-mono uppercase text-slate-500">Card Number</dt>
                <dd className="font-semibold font-mono">N° {result.cardNumber || "—"}</dd>
              </div>
              <div className="col-span-2">
                <dt className="text-[11px] font-mono uppercase text-slate-500">Cardholder</dt>
                <dd className="text-base font-bold">{result.employeeName || "—"}</dd>
              </div>
              <div>
                <dt className="text-[11px] font-mono uppercase text-slate-500">Designation</dt>
                <dd className="font-medium">{result.designation || "—"}</dd>
              </div>
              <div>
                <dt className="text-[11px] font-mono uppercase text-slate-500">Department</dt>
                <dd className="font-medium">{result.department || "—"}</dd>
              </div>
              <div>
                <dt className="text-[11px] font-mono uppercase text-slate-500">Issued / Valid Thru</dt>
                <dd className="font-mono text-xs">{result.issuedMonthLabel || "—"} → {result.validThruLabel || "—"}</dd>
              </div>
              <div>
                <dt className="text-[11px] font-mono uppercase text-slate-500">Base Location</dt>
                <dd className="font-medium">{result.baseLocation || "Hyderabad"}</dd>
              </div>
            </dl>
          ) : null}

          <div className="border-t border-black/10 dark:border-white/10 pt-4 flex items-center justify-between text-xs text-slate-500">
            <span>{result.companyLegalName ?? "Esperance Tech Pvt. Ltd."}</span>
            <Link href="/login" className="font-medium text-emerald-700 dark:text-[#A3E635] hover:underline">
              EOS Portal
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
