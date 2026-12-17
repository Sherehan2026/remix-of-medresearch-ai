import { describe, expect, it } from "vitest";
import { emptyVerifiedRow, mergeImportedDraftRows, type VerifiedRow } from "@/lib/meta-analysis";

function row(pmid: string, values: Partial<VerifiedRow>): VerifiedRow {
  return { ...emptyVerifiedRow(pmid), ...values };
}

describe("extraction draft merge precedence", () => {
  it("keeps the latest record over a stale visible row during import recovery snapshots", () => {
    const staleVisible = row("123", { outcome: "", estimate: "", se: "" });
    const newlyImported = row("123", {
      outcome: "Imported outcome",
      estimate: "0.42",
      se: "0.12",
      provenance: "imported",
    });

    const merged = mergeImportedDraftRows({ "123": newlyImported }, [staleVisible]);

    expect(merged).toHaveLength(1);
    expect(merged[0]?.outcome).toBe("Imported outcome");
    expect(merged[0]?.estimate).toBe("0.42");
    expect(merged[0]?.provenance).toBe("imported");
  });
});
