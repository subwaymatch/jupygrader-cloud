import { describe, expect, it } from "vitest";
import { courseEnded, courseSpanLabel, courseTermLabel, fmtAt, fmtDay, median, parseScore } from "@/lib/shared/format";
import { uploadOrder } from "@/lib/shared/uploads";
import { localPath } from "@/lib/shared/url";

describe("course date labels", () => {
  it("shortens the start date when both dates are in the same year", () => {
    expect(courseSpanLabel("2026-08-25", "2026-12-12", false)).toBe("Aug 25 to Dec 12, 2026");
    expect(courseSpanLabel("2026-09-01", "2027-01-15", false)).toBe("Sep 1, 2026 to Jan 15, 2027");
  });

  it("shows only the end date without a start date or when the course ends automatically", () => {
    expect(courseSpanLabel(null, "2027-10-30", true)).toBe("Until Oct 30, 2027");
    expect(courseSpanLabel("2026-10-30", "2027-10-30", true)).toBe("Until Oct 30, 2027");
  });

  it("counts term weeks from the start date", () => {
    expect(courseTermLabel("2026-08-25", "2026-12-12", false, "2026-08-25")).toBe("Week 1 of 16");
    expect(courseTermLabel("2026-08-25", "2026-12-12", false, "2026-08-31")).toBe("Week 1 of 16");
    expect(courseTermLabel("2026-08-25", "2026-12-12", false, "2026-10-30")).toBe("Week 10 of 16");
    expect(courseTermLabel("2026-08-25", "2026-12-12", false, "2026-12-12")).toBe("Week 16 of 16");
    expect(courseTermLabel("2026-08-25", "2027-08-25", true, "2026-10-30")).toBe("Week 10");
  });

  it("says when a course starts, and nothing once it has ended or without a start date", () => {
    expect(courseTermLabel("2026-11-09", "2027-03-01", false, "2026-10-30")).toBe("Starts Nov 9");
    expect(courseTermLabel("2027-01-12", "2027-05-01", false, "2026-10-30")).toBe("Starts Jan 12, 2027");
    expect(courseTermLabel("2026-01-12", "2026-05-01", false, "2026-10-30")).toBeNull();
    expect(courseTermLabel(null, "2027-05-01", true, "2026-10-30")).toBeNull();
  });
});

describe("dates and times", () => {
  it("shows a timestamp in the zone it's asked for", () => {
    expect(fmtAt("2026-11-02T02:30:00Z", "UTC")).toBe("Nov 2, 2:30 AM");
    expect(fmtAt("2026-11-02T02:30:00Z", "America/New_York")).toBe("Nov 1, 9:30 PM");
    expect(fmtDay("2026-11-02T02:30:00Z", "America/New_York")).toBe("Nov 1");
  });

  it("keeps a calendar day the same everywhere", () => {
    for (const zone of ["UTC", "America/Los_Angeles", "Pacific/Kiritimati"]) expect(fmtDay("2026-10-26", zone)).toBe("Oct 26");
  });
});

describe("localPath", () => {
  it("keeps a page of this site", () => {
    expect(localPath("/invite/abc?x=1#y", "/home")).toBe("/invite/abc?x=1#y");
  });

  it("falls back for anything that leads to another site", () => {
    for (const p of [undefined, "", "invite", "https://evil.example", "//evil.example", "/\\evil.example/x", "/\t/evil.example", "javascript:alert(1)"]) expect(localPath(p, "/home")).toBe("/home");
  });
});

describe("parseScore", () => {
  it("reads numbers and numbers typed as text", () => {
    expect(parseScore(0)).toBe(0);
    expect(parseScore("0")).toBe(0);
    expect(parseScore(" 17.5 ")).toBe(17.5);
  });

  it("doesn't turn an empty or invalid field into 0", () => {
    expect(parseScore("")).toBeNull();
    expect(parseScore("   ")).toBeNull();
    expect(parseScore("abc")).toBeNull();
    expect(parseScore(null)).toBeNull();
    expect(parseScore(undefined)).toBeNull();
    expect(parseScore(NaN)).toBeNull();
    expect(parseScore(Infinity)).toBeNull();
  });
});

describe("courseEnded", () => {
  it("waits until the last day is over everywhere", () => {
    // 11:59 on Dec 13 in UTC is still Dec 12 at UTC-12.
    expect(courseEnded("2026-12-12", Date.UTC(2026, 11, 13, 11, 59))).toBe(false);
    expect(courseEnded("2026-12-12", Date.UTC(2026, 11, 13, 12, 0))).toBe(true);
    expect(courseEnded("2026-12-12", Date.UTC(2026, 11, 12, 0, 0))).toBe(false);
    expect(courseEnded("", Date.UTC(2026, 11, 13))).toBe(false);
  });
});

describe("median", () => {
  it("is exact between two scores", () => {
    expect(median([72, 72.5])).toBe(72.25);
    expect(median([10, 9, 100])).toBe(10);
    expect(median([])).toBeNull();
  });
});

describe("uploadOrder", () => {
  it("groups files that were sent together, whatever order they're given in", () => {
    const at = (s: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, s)).toISOString();
    const order = uploadOrder([
      { id: "late", uploadedAt: at(300) },
      { id: "b", uploadedAt: at(20) },
      { id: "a", uploadedAt: at(0) },
      { id: "c", uploadedAt: at(45) },
    ]);
    expect(Object.fromEntries(order)).toEqual({ a: 0, b: 0, c: 0, late: 1 });
  });
});
