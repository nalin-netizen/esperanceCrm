import { describe, expect, it } from "vitest";
import {
  calculateMonthlyPacing,
  formatInrFromPaise,
  generateSafeCsv,
  normalizeEmail,
  normalizePhone,
  sanitizeCsvCell
} from "@ba/utils";
import { KPIService } from "@ba/services";

describe("KPI Pacing, Normalization & Security Utilities", () => {
  it("computes monthly KPI pacing matching Architecture V1.1 PDF page 9 example", () => {
    // Example from PDF p.9: 11 of 22 days, 20-meeting target gives 10 expected; red threshold 7.5
    const result = calculateMonthlyPacing({
      actual: 7,
      monthlyTarget: 20,
      redThreshold: 15,
      greenThreshold: 20,
      elapsedWorkingDays: 11,
      totalWorkingDays: 22
    });
    expect(result.expectedToDate).toBe(10);
    expect(result.scaledRedThreshold).toBe(7.5);
    expect(result.scaledGreenThreshold).toBe(10);
    expect(result.ragStatus).toBe("red");

    const greenResult = KPIService.getMonthlyMeetingPacing(10, 11, 22);
    expect(greenResult.ragStatus).toBe("green");
  });

  it("evaluates SDR daily call RAG thresholds (<35 red, 35-49 yellow, 50+ green)", () => {
    expect(KPIService.getSdrDailyCallRag(34).ragStatus).toBe("red");
    expect(KPIService.getSdrDailyCallRag(35).ragStatus).toBe("yellow");
    expect(KPIService.getSdrDailyCallRag(49).ragStatus).toBe("yellow");
    expect(KPIService.getSdrDailyCallRag(50).ragStatus).toBe("green");
  });

  it("handles zero-day boundary safely", () => {
    const zero = calculateMonthlyPacing({
      actual: 0,
      monthlyTarget: 20,
      redThreshold: 15,
      greenThreshold: 20,
      elapsedWorkingDays: 0,
      totalWorkingDays: 22
    });
    expect(zero.expectedToDate).toBe(0);
    expect(zero.ragStatus).toBe("yellow");
  });

  it("formats paise accurately to INR", () => {
    expect(formatInrFromPaise(45000000)).toContain("4,50,000");
  });

  it("normalizes Indian phone numbers and emails", () => {
    expect(normalizePhone("98201 11222")).toBe("+919820111222");
    expect(normalizePhone("+91 9820111222")).toBe("+919820111222");
    expect(normalizeEmail("  Suresh@Kinetix.Example ")).toBe("suresh@kinetix.example");
    expect(normalizeEmail("not-an-email")).toBeNull();
  });

  it("neutralizes spreadsheet formula injection payloads in CSV exports", () => {
    expect(sanitizeCsvCell("=CMD('calc')")).toBe("\"'=CMD('calc')\"");
    expect(sanitizeCsvCell("+1+1")).toBe("\"'+1+1\"");
    expect(sanitizeCsvCell("-2+3")).toBe("\"'-2+3\"");
    expect(sanitizeCsvCell("@SUM(A1:A2)")).toBe("\"'@SUM(A1:A2)\"");

    const csv = generateSafeCsv(["Company", "Notes"], [["Acme", "=HYPERLINK(\"http://evil\")"]]);
    expect(csv).toContain("\"'=HYPERLINK(\"\"http://evil\"\")\"");
  });
});
