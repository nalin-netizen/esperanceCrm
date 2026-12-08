import { describe, expect, it } from "vitest";
import {
  classifyRecordParam,
  formatDate,
  formatDateTime,
  humanizeValue,
  ROLE_LABELS,
  ROLE_SHORT_LABELS,
  routes
} from "@esperance/ba/shared-core";
import { buildBreadcrumbs } from "@/lib/breadcrumbs";
import { DEFAULT_PAGE_SIZE, PAGE_SIZE_OPTIONS, parsePageParam, parsePageSizeParam } from "@/lib/list-params";

describe("Pagination Params, Breadcrumbs, Reference URLs & Terminology", () => {
  it("parses and constrains page and page-size query parameters cleanly", () => {
    expect(DEFAULT_PAGE_SIZE).toBe(25);
    expect(PAGE_SIZE_OPTIONS).toEqual([10, 25, 50, 100]);

    expect(parsePageParam("3")).toBe(3);
    expect(parsePageParam("-2")).toBe(1);
    expect(parsePageParam("abc")).toBe(1);

    expect(parsePageSizeParam("10")).toBe(10);
    expect(parsePageSizeParam("50")).toBe(50);
    expect(parsePageSizeParam("100")).toBe(100);
    expect(parsePageSizeParam("999")).toBe(25);
    expect(parsePageSizeParam(undefined)).toBe(25);
  });

  it("constructs lowercase reference URLs and classifies reference codes vs legacy UUIDs", () => {
    expect(routes.employee({ id: "22222222-2222-4222-8222-222222222201", code: "ESP-E-0001" })).toBe("/employees/esp-e-0001");
    expect(routes.lead({ id: "33333333-3333-4333-8333-333333333301", code: "ESP-L-000001" })).toBe("/leads/esp-l-000001");
    expect(routes.client({ id: "44444444-4444-4444-8444-444444444401", code: "ESP-C-000001" })).toBe("/clients/esp-c-000001");

    expect(classifyRecordParam("employee", "esp-e-0005")).toEqual({ type: "code", code: "ESP-E-0005" });
    expect(classifyRecordParam("lead", "ESP-L-000012")).toEqual({ type: "code", code: "ESP-L-000012" });
    expect(classifyRecordParam("client", "44444444-4444-4444-8444-444444444401")).toEqual({
      type: "uuid",
      id: "44444444-4444-4444-8444-444444444401"
    });
    expect(classifyRecordParam("employee", "admin@example.com")).toEqual({ type: "invalid" });
  });

  it("builds human-readable breadcrumbs without exposing raw IDs", () => {
    expect(buildBreadcrumbs("/employees/esp-e-0001", "Aarav Mehta")).toEqual([
      { label: "Organization" },
      { label: "Employees", href: "/employees" },
      { label: "Aarav Mehta" }
    ]);
    expect(buildBreadcrumbs("/leads/esp-l-000002", null)).toEqual([
      { label: "CRM" },
      { label: "Leads", href: "/leads" },
      { label: "Details" }
    ]);
    expect(buildBreadcrumbs("/clients/register", null)).toEqual([
      { label: "CRM" },
      { label: "Clients", href: "/clients" },
      { label: "Register Prospect" }
    ]);
  });

  it("formats dates cleanly in Asia/Kolkata and provides understandable role labels", () => {
    expect(formatDate("2026-12-07")).toBe("7 Dec 2026");
    expect(formatDateTime("2026-12-07T06:00:00.000Z")).toBe("7 Dec 2026, 11:30 AM");
    expect(humanizeValue("follow_up_required")).toBe("Follow up required");
    expect(ROLE_LABELS.sdr).toBe("Sales Development Representative (SDR)");
    expect(ROLE_SHORT_LABELS.sdr).toBe("SDR");
  });
});
