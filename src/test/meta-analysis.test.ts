import { describe, expect, it } from "vitest";
import { draftSchema, emptyVerifiedRow, importSchema, MAX_IMPORT_FILE_BYTES, sanitizeImportedRow, draftSnapshotMatches, isRelevantDraftStorageEvent, isDraftRowCountSupported, findImportConflicts, prepareImportedRecords, recordsFromDraftRows, mergeDraftRows, safeSourceUrl, studyExtractionIdentity, updateVerifiedRow, poolStudies, poolingIssues, editorialStatusPoolingIssues, studyEffect, type VerifiedRow} from "@/lib/meta-analysis";
function row(pmid: string, values: Partial<VerifiedRow>): VerifiedRow {
  return { ...emptyVerifiedRow(pmid), outcome: "Outcome", definition: "Same definition", units: "points", population: "Adults", intervention: "Treatment", comparator: "Control", followUp: "12 weeks", design: "Parallel randomized trial", sourceUrl: "https://example.org/publication", sourceLocation: "Table 2", sourceQuote: "Verified unit-test fixture, not a clinical record", verified: true, independent: true, compatible: true, ...values };
}
const estimates: [VerifiedRow, VerifiedRow, VerifiedRow] = [row("1", { estimate: ".2", se: ".2" }), row("2", { estimate: ".5", se: ".3" }), row("3", { estimate: "-.1", se: ".25" })];
describe("PubMed editorial status eligibility", () => {
  it("blocks records without a verified current PubMed editorial-status check", () => {
    expect(editorialStatusPoolingIssues([{ pmid: "123", editorialStatusChecked: false }])).toHaveLength(1);
    expect(editorialStatusPoolingIssues([{ pmid: "123" }])).toHaveLength(1);
  });
  it("blocks retractions and unresolved correction or concern notices", () => {
    for (const flag of ["retracted", "has_correction", "has_expression_of_concern"] as const) {
      expect(editorialStatusPoolingIssues([{ pmid: "123", editorialStatusChecked: true, editorialFlags: [flag] }])).toHaveLength(1);
    }
  });
  it("allows only a checked record with no editorial flags", () => {
    expect(editorialStatusPoolingIssues([{ pmid: "123", editorialStatusChecked: true, editorialFlags: [] }])).toEqual([]);
  });
  it("blocks risky editorial relations even when legacy records have no derived flags", () => {
    const riskyRelations = [
      "RetractionIn", "RetractionOf", "ErratumIn", "ErratumFor",
      "ExpressionOfConcernIn", "ExpressionOfConcernFor",
      "CorrectedandRepublishedIn", "CorrectedandRepublishedFrom",
      "RetractedandRepublishedIn", "RetractedandRepublishedFrom",
    ] as const;
    for (const type of riskyRelations) {
      expect(editorialStatusPoolingIssues([{
        pmid: "123", editorialStatusChecked: true, editorialFlags: [], editorialRelations: [{ type }],
      }])).toHaveLength(1);
    }
  });

  it("allows non-risk editorial relations without a derived flag", () => {
    expect(editorialStatusPoolingIssues([{
      pmid: "123", editorialStatusChecked: true, editorialFlags: [], editorialRelations: [{ type: "CommentOn" }],
    }])).toEqual([]);
  });
});

describe("Verified inverse-variance pooling", () => {
  it("matches independently calculated fixed and DL random-effect fixtures", () => {
    const fixed = poolStudies(estimates, "estimate", "MD", "fixed", "Common-effect test fixture");
    expect(fixed.estimate).toBeCloseTo(.1718550106609808, 8);
    expect(fixed.Q).toBeCloseTo(2.398720682302771, 8);
    expect(fixed.tau2).toBeCloseTo(.012142857142857, 8);
    expect(fixed.included.reduce((sum, r) => sum + r.weight, 0)).toBeCloseTo(100, 10);
    const random = poolStudies(estimates, "estimate", "MD", "random", "Different true effects test fixture");
    expect(random.estimate).toBeCloseTo(.174458514, 7);
    expect(random.se).toBeCloseTo(.153636440, 7);
    expect(random.lower).toBeLessThan(random.estimate);
    expect(random.upper).toBeGreaterThan(random.estimate);
  });
  it("uses an independently checked modified Hartung–Knapp interval for random effects with three studies", () => {
    const result = poolStudies(estimates, "estimate", "MD", "random", "Modified Hartung-Knapp validation fixture");
    expect(result.ciMethod).toBe("modified-hartung-knapp-dl");
    expect(result.hkQ).toBeCloseTo(1.0296113416739894, 8);
    expect(result.ciSe).toBeCloseTo(0.1558945363977489, 8);
    expect(result.ciCritical).toBeCloseTo(4.302652729749462, 7);
    expect(result.lower).toBeCloseTo(-0.49630153875607735, 7);
    expect(result.upper).toBeCloseTo(0.8452185664135248, 7);
    expect(result.upper - result.lower).toBeGreaterThan(2 * 1.959963984540054 * result.se);
  });
  it("uses the four-study t critical value at three degrees of freedom", () => {
    const result = poolStudies(
      [
        row("four-1", { estimate: "1", se: "0.2" }),
        row("four-2", { estimate: "1", se: "0.3" }),
        row("four-3", { estimate: "1", se: "0.4" }),
        row("four-4", { estimate: "1", se: "0.5" }),
      ],
      "estimate", "MD", "random", "Four-study small-sample t fixture"
    );
    expect(result.ciMethod).toBe("modified-hartung-knapp-dl");
    expect(result.ciCritical).toBeCloseTo(3.1824463053, 8);
    expect(result.hkQ).toBe(0);
  });
  it("retains the explicitly limited Wald interval for only two random-effects studies", () => {
    const result = poolStudies(
      [row("two-1", { estimate: "0.2", se: "0.2" }), row("two-2", { estimate: "0.5", se: "0.3" })],
      "estimate", "MD", "random", "Two-study limitation fixture"
    );
    expect(result.ciMethod).toBe("normal-wald");
    expect(result.hkQ).toBeNull();
    expect(result.ciCritical).toBeCloseTo(1.959963984540054, 8);
  });
  it("applies the modified variance floor when three studies show no excess heterogeneity", () => {
    const result = poolStudies(
      [row("zero-1", { estimate: "2", se: "0.2" }), row("zero-2", { estimate: "2", se: "0.3" }), row("zero-3", { estimate: "2", se: "0.4" })],
      "estimate", "MD", "random", "Zero heterogeneity modified interval fixture"
    );
    expect(result.tau2).toBe(0);
    expect(result.hkQ).toBe(0);
    expect(result.ciSe).toBeCloseTo(result.se, 10);
    expect(result.ciCritical).toBeGreaterThan(1.959963984540054);
  });
  it("preserves the intervention-minus-comparator direction for MD and SMD", () => {
    const md = studyEffect(row("md-direction", {
      nTreatment: "40", meanTreatment: "6", sdTreatment: "2",
      nControl: "40", meanControl: "8", sdControl: "2",
    }), "continuous", "MD");
    expect(md.y).toBeLessThan(0);
    const reversed = studyEffect(row("md-reversed", {
      nTreatment: "40", meanTreatment: "8", sdTreatment: "2",
      nControl: "40", meanControl: "6", sdControl: "2",
    }), "continuous", "MD");
    expect(reversed.y).toBeGreaterThan(0);
  });
  it("preserves intervention-to-comparator direction for RR and OR", () => {
    const protective = row("protective", {
      nTreatment: "100", eventsTreatment: "10",
      nControl: "100", eventsControl: "20",
    });
    expect(studyEffect(protective, "binary", "RR").y).toBeLessThan(0);
    expect(studyEffect(protective, "binary", "OR").y).toBeLessThan(0);
    const reversed = row("reversed", {
      nTreatment: "100", eventsTreatment: "20",
      nControl: "100", eventsControl: "10",
    });
    expect(studyEffect(reversed, "binary", "RR").y).toBeGreaterThan(0);
    expect(studyEffect(reversed, "binary", "OR").y).toBeGreaterThan(0);
  });
  it("calculates binary RR from events and denominators on the log scale", () => {
    const rows: [VerifiedRow, VerifiedRow, VerifiedRow] = [row("1", { nTreatment: "100", eventsTreatment: "10", nControl: "100", eventsControl: "20" }), row("2", { nTreatment: "80", eventsTreatment: "5", nControl: "90", eventsControl: "10" }), row("3", { nTreatment: "120", eventsTreatment: "20", nControl: "110", eventsControl: "15" })];
    expect(studyEffect(rows[0], "binary", "RR").y).toBeCloseTo(Math.log(.5), 10);
    expect(studyEffect(rows[0], "binary", "RR").variance).toBeCloseTo(.13, 10);
    const result = poolStudies(rows, "binary", "RR", "fixed", "Compatible binary outcome fixture");
    expect(result.estimate).toBeCloseTo(.777167, 5);
    expect(result.Q).toBeCloseTo(3.940079, 5);
    expect(result.lower).toBeGreaterThan(0);
  });
  it("calculates OR without silently substituting RR", () => {
    const effect = studyEffect(row("1", { nTreatment: "100", eventsTreatment: "10", nControl: "100", eventsControl: "20" }), "binary", "OR");
    expect(Math.exp(effect.y)).toBeCloseTo(4 / 9, 10);
    expect(effect.variance).toBeCloseTo(1 / 10 + 1 / 90 + 1 / 20 + 1 / 80, 10);
  });
  it("calculates MD pooling and Hedges g with documented sampling variance", () => {
    const rows: [VerifiedRow, VerifiedRow, VerifiedRow] = [row("1", { nTreatment: "40", meanTreatment: "10", sdTreatment: "2", nControl: "40", meanControl: "8", sdControl: "2" }), row("2", { nTreatment: "35", meanTreatment: "12", sdTreatment: "3", nControl: "35", meanControl: "10", sdControl: "3" }), row("3", { nTreatment: "50", meanTreatment: "9", sdTreatment: "2", nControl: "50", meanControl: "8", sdControl: "2" })];
    const result = poolStudies(rows, "continuous", "MD", "fixed", "Same unit compatible outcomes");
    expect(result.estimate).toBeCloseTo(1.526315789, 8);
    expect(result.Q).toBeCloseTo(3.289473684, 8);
    expect(result.tau2).toBeCloseTo(.160130719, 8);
    const hedges = studyEffect(rows[0], "continuous", "SMD");
    const g = 1 - 3 / 311;
    expect(hedges.y).toBeCloseTo(g, 10);
    expect(hedges.variance).toBeCloseTo(0.05 + (g * g) / (2 * 78), 10);
  });
  it("derives SE from a symmetric log-scale 95% CI only", () => {
    const effect = studyEffect(row("1", { estimate: "2", lower: "1", upper: "4" }), "estimate", "RR");
    expect(effect.y).toBeCloseTo(Math.log(2), 10);
    expect(Math.sqrt(effect.variance)).toBeCloseTo(Math.log(4) / (2 * 1.959963984540054), 8);
    expect(() => studyEffect(row("1", { estimate: "2", lower: "1.9", upper: "4" }), "estimate", "RR")).toThrow();
  });
  it("refuses pooling abstracts-only, unverified, missing, incompatible or p-value-only data", () => {
    expect(() => poolStudies([estimates[0]], "estimate", "MD", "fixed", "Test rationale")).toThrow();
    expect(poolingIssues([row("1", { verified: false }), row("2", {})], "binary", "RR", true).join(" ")).toContain("verify numerical inputs");
    expect(() => poolStudies([estimates[0], { ...estimates[1], definition: "Different" }], "estimate", "MD", "fixed", "Test rationale")).toThrow();
    expect(() => studyEffect(row("1", {}), "estimate", "MD")).toThrow("missing");
    expect(() => studyEffect(row("1", { estimate: "1", se: "0" }), "estimate", "MD")).toThrow();
  });
  it("blocks pooling when population or follow-up time point differs", () => {
    for (const [field, value] of [["population", "Children"], ["followUp", "24 weeks"]] as const) {
      const rows = [
        row("context-1", { estimate: "1", se: "0.2" }),
        row("context-2", { estimate: "1.2", se: "0.3", [field]: value }),
      ];
      expect(poolingIssues(rows, "estimate", "MD", true).join(" ")).toContain(`Harmonize ${field}`);
      expect(() => poolStudies(rows, "estimate", "MD", "fixed", "Context mismatch fixture")).toThrow(`Harmonize ${field}`);
    }
  });
  it("blocks reported mean-difference pooling across different measurement units", () => {
    const rows = [
      row("estimate-mm", { units: "mm", estimate: "2", se: "0.4" }),
      row("estimate-cm", { units: "cm", estimate: "0.2", se: "0.04" }),
    ];
    expect(poolingIssues(rows, "estimate", "MD", true).join(" ")).toContain("MD requires the same measurement units");
    expect(() => poolStudies(rows, "estimate", "MD", "fixed", "Reported effects use different units")).toThrow("MD requires the same measurement units");
  });
  it("blocks mean-difference pooling when measurement units are missing", () => {
    const rows = [
      row("unit-1", { units: "", estimate: "1", se: "0.2" }),
      row("unit-2", { units: "", estimate: "1.2", se: "0.3" }),
    ];
    expect(poolingIssues(rows, "estimate", "MD", true).join(" ")).toContain("units is missing");
    expect(() => poolStudies(rows, "estimate", "MD", "fixed", "Same outcome but units omitted")).toThrow("units is missing");
  });
  it("blocks unsupported dependent or multi-arm designs from independent two-arm pooling", () => {
    const designs = ["Cluster randomized trial", "Crossover trial", "Paired study", "Split-mouth randomized trial", "Repeated-measures study", "Multi-arm randomized trial", "Three-arm randomized trial", "Time-to-event analysis", "Survival analysis", "Overlapping cohorts"];
    for (const design of designs) {
      const rows = [
        row("design-1", { design, estimate: "1", se: "0.2" }),
        row("design-2", { estimate: "1.2", se: "0.3" }),
      ];
      expect(poolingIssues(rows, "estimate", "MD", true).join(" ")).toContain("not supported by the current independent two-arm pooling method");
      expect(() => poolStudies(rows, "estimate", "MD", "fixed", "Test unsupported design")).toThrow("not supported by the current independent two-arm pooling method");
    }
  });
  it("rejects sample sizes outside JavaScript safe-integer precision", () => {
    const unsafe = row("unsafe", {
      nTreatment: "9007199254740992",
      eventsTreatment: "10",
      nControl: "100",
      eventsControl: "10",
    });
    expect(() => studyEffect(unsafe, "binary", "RR")).toThrow("safe integer");
  });
  it("rejects finite inputs whose derived variance overflows or underflows", () => {
    const hugeSd = row("huge-sd", {
      nTreatment: "2", meanTreatment: "1", sdTreatment: "1e308",
      nControl: "2", meanControl: "0", sdControl: "1",
    });
    expect(() => studyEffect(hugeSd, "continuous", "MD")).toThrow("variance must be finite and positive");
    const hugeSe = row("huge-se", { estimate: "1", se: "1e308" });
    expect(() => studyEffect(hugeSe, "estimate", "MD")).toThrow("variance must be finite and positive");
  });
  it("documents that RR and OR standard errors are supplied on the log-ratio scale", () => {
    const ratio = row("ratio-se", { estimate: "2", se: "0.2" });
    const effect = studyEffect(ratio, "estimate", "RR");
    expect(effect.y).toBeCloseTo(Math.log(2), 12);
    expect(effect.variance).toBeCloseTo(0.04, 12);
  });
  it("rejects simultaneous SE and confidence-interval inputs instead of silently ignoring bounds", () => {
    const withBothBounds = row("both", { estimate: "1.5", se: "0.2", lower: "1.1", upper: "1.9" });
    expect(() => studyEffect(withBothBounds, "estimate", "MD")).toThrow("either the effect SE or both 95% CI bounds");
    const withOneBound = row("one-bound", { estimate: "1.5", se: "0.2", lower: "1.1" });
    expect(() => studyEffect(withOneBound, "estimate", "MD")).toThrow("either the effect SE or both 95% CI bounds");
  });
  it("rejects ratio confidence limits that underflow to zero", () => {
    const rows = [
      row("tiny-ratio-1", { estimate: "1e-320", se: "10" }),
      row("tiny-ratio-2", { estimate: "1e-320", se: "10" }),
    ];
    expect(() => poolStudies(rows, "estimate", "RR", "fixed", "Extreme ratio boundary fixture")).toThrow("overflow or underflow");
  });
  it("rejects zero cells and impossible event counts without automatic correction", () => {
    const study = row("1", { nTreatment: "100", eventsTreatment: "100", nControl: "100", eventsControl: "50" });
    expect(() => studyEffect(study, "binary", "RR")).toThrow("Zero cells");
    expect(() => studyEffect(study, "binary", "OR")).toThrow("Zero cells");
    expect(() => studyEffect(row("1", { nTreatment: "100", eventsTreatment: "0", nControl: "100", eventsControl: "10" }), "binary", "RR")).toThrow("Zero cells");
    expect(() => studyEffect(row("1", { nTreatment: "10", eventsTreatment: "20", nControl: "100", eventsControl: "10" }), "binary", "OR")).toThrow();
  });
  it("sets I² and DL tau² to zero when there is no excess heterogeneity", () => {
    const result = poolStudies([row("1", { estimate: "2", se: "1" }), row("2", { estimate: "2", se: "2" })], "estimate", "MD", "random", "Homogeneous test fixture");
    expect(result.Q).toBe(0); expect(result.I2).toBe(0); expect(result.tau2).toBe(0);
  });
  it("accepts stable identifiers from non-PubMed sources and rejects blank identifiers", () => {
    const doi = row("DOI:10.1000/example", { estimate: "0.2", se: "0.1" });
    const pmcid = row("PMCID:PMC123456", { estimate: "0.3", se: "0.1" });
    expect(importSchema.safeParse({ version: 1, rows: [doi, pmcid] }).success).toBe(true);
    expect(importSchema.safeParse({ version: 1, rows: [{ ...doi, pmid: "   " }] }).success).toBe(false);
    expect(importSchema.safeParse({ version: 1, rows: [{ ...doi, pmid: "x".repeat(201) }] }).success).toBe(false);
  });
  it("resets imported attestations while preserving numerical values and source provenance", () => {
    const source = row("imported-attestation", {
      provenance: "user-entered",
      verified: true,
      independent: true,
      compatible: true,
      estimate: "0.42",
      se: "0.12",
      sourceUrl: "https://example.org/full-text",
      sourceLocation: "Supplementary Table S2, row 4",
      sourceQuote: "Reported estimate and confidence interval excerpt",
    });
    const imported = sanitizeImportedRow(source);
    expect(imported.provenance).toBe("imported");
    expect(imported.verified).toBe(false);
    expect(imported.independent).toBe(false);
    expect(imported.compatible).toBe(false);
    expect(imported.estimate).toBe("0.42");
    expect(imported.se).toBe("0.12");
    expect(imported.sourceUrl).toBe(source.sourceUrl);
    expect(imported.sourceLocation).toBe(source.sourceLocation);
    expect(imported.sourceQuote).toBe(source.sourceQuote);
  });
  it("validates and preserves analysis settings in saved drafts and portable exports", () => {
    const analysis = { mode: "continuous", measure: "SMD", model: "random", justification: "Prespecified clinical and methodological rationale" };
    const payload = { version: 1, analysis, rows: [row("settings-1", {})] };
    expect(draftSchema.safeParse(payload).success).toBe(true);
    expect(importSchema.safeParse(payload).success).toBe(true);
    expect(draftSchema.safeParse({ ...payload, analysis: { ...analysis, model: "unsupported" } }).success).toBe(false);
    expect(draftSchema.safeParse({ version: 1, rows: payload.rows }).success).toBe(true);
  });
  it("rejects effect measures that do not match the imported data mode", () => {
    const base = { version: 1, rows: [row("mode-measure-1", {})] };
    const invalidSettings = [
      { mode: "binary", measure: "MD", model: "fixed", justification: "A sufficiently detailed rationale" },
      { mode: "binary", measure: "SMD", model: "fixed", justification: "A sufficiently detailed rationale" },
      { mode: "continuous", measure: "RR", model: "fixed", justification: "A sufficiently detailed rationale" },
      { mode: "continuous", measure: "OR", model: "fixed", justification: "A sufficiently detailed rationale" },
    ];
    for (const analysis of invalidSettings) {
      expect(importSchema.safeParse({ ...base, analysis }).success).toBe(false);
      expect(draftSchema.safeParse({ ...base, analysis }).success).toBe(false);
    }
  });
  it("accepts every supported effect measure for reported-estimate input mode", () => {
    for (const measure of ["RR", "OR", "MD", "SMD"] as const) {
      expect(importSchema.safeParse({
        version: 1,
        rows: [row("estimate-mode-" + measure, {})],
        analysis: { mode: "estimate", measure, model: "fixed", justification: "" },
      }).success).toBe(true);
    }
  });
  it("rebuilds the live record index when restoring a saved draft", () => {
    const restored = recordsFromDraftRows([row("123", { sourceQuote: "Saved excerpt" }), row("456", { outcome: "Saved outcome" })]);
    expect(restored["123"]?.sourceQuote).toBe("Saved excerpt");
    expect(restored["456"]?.outcome).toBe("Saved outcome");
    expect(Object.keys(restored)).toEqual(["123", "456"]);
  });
  it("checks import conflicts against the latest records snapshot before merging", () => {
    const initial = { "123": emptyVerifiedRow("123") };
    const latest = { "123": row("123", { sourceQuote: "Edited while file was being read" }) };
    const incoming = [row("123", { outcome: "Imported outcome" })];
    expect(prepareImportedRecords(initial, incoming).ok).toBe(true);
    const latestResult = prepareImportedRecords(latest, incoming);
    expect(latestResult).toEqual({ ok: false, conflicts: ["123"] });
  });
  it("protects non-empty existing rows from silent import replacement", () => {
    const existing = { "123": row("123", { outcome: "Existing outcome", sourceQuote: "Existing excerpt" }) };
    expect(findImportConflicts(existing, [row("123", { outcome: "New outcome" })])).toEqual(["123"]);
    expect(findImportConflicts(existing, [row("456", { outcome: "New study" })])).toEqual([]);
    expect(findImportConflicts({ "123": emptyVerifiedRow("123") }, [row("123", { outcome: "Imported outcome" })])).toEqual([]);
  });

  it("collapses multiple empty canonical aliases when importing one publication", () => {
    const existing = {
      "doi-label": emptyVerifiedRow("DOI:10.1000/example"),
      "doi-url": emptyVerifiedRow("https://doi.org/10.1000/Example"),
    };
    const prepared = prepareImportedRecords(existing, [
      row("doi:10.1000/example", { outcome: "Imported outcome" }),
    ]);
    expect(prepared.ok).toBe(true);
    if (prepared.ok) {
      expect(Object.keys(prepared.records)).toEqual(["doi-label"]);
      expect(Object.values(prepared.records)).toHaveLength(1);
      expect(prepared.records["doi-label"]?.outcome).toBe("Imported outcome");
    }
  });

  it("does not miss non-empty legacy aliases after an empty canonical match", () => {
    const existing = {
      "DOI:10.1000/example": emptyVerifiedRow("DOI:10.1000/example"),
      "legacy-doi-alias": row("https://doi.org/10.1000/Example", { outcome: "Protected existing outcome" }),
    };
    expect(findImportConflicts(existing, [
      row("doi:10.1000/example", { outcome: "Incoming replacement" }),
    ])).toEqual(["doi:10.1000/example"]);
    expect(prepareImportedRecords(existing, [
      row("doi:10.1000/example", { outcome: "Incoming replacement" }),
    ])).toMatchObject({ ok: false });
  });

  it("fills an empty existing record by canonical identity without creating a DOI alias duplicate", () => {
    const existing = { "DOI:10.1000/Example": emptyVerifiedRow("DOI:10.1000/Example") };
    const prepared = prepareImportedRecords(existing, [
      row("https://doi.org/10.1000/example", { outcome: "Imported outcome" }),
    ]);
    expect(prepared.ok).toBe(true);
    if (prepared.ok) {
      expect(Object.keys(prepared.records)).toEqual(["DOI:10.1000/Example"]);
      const imported = prepared.records["DOI:10.1000/Example"];
      if (!imported) throw new Error("Expected the existing DOI record to be preserved");
      expect(imported.pmid).toBe("DOI:10.1000/Example");
      expect(imported.outcome).toBe("Imported outcome");
    }
  });
  it("rejects duplicate study identifiers in imports and stored drafts", () => {
    const duplicateRows = [row("duplicate-pmid", {}), row("duplicate-pmid", { outcome: "Conflicting duplicate" })];
    expect(importSchema.safeParse({ version: 1, rows: duplicateRows }).success).toBe(false);
    expect(draftSchema.safeParse({ version: 1, rows: duplicateRows }).success).toBe(false);
    expect(importSchema.safeParse({ version: 1, rows: [row("unique-a", {}), row("unique-b", {})] }).success).toBe(true);
  });

  it("treats DOI and PMCID case variants as the same publication identity", () => {
    const doiRows = [row("DOI:10.1000/Example", {}), row("doi:10.1000/example", {})];
    const pmcidRows = [row("PMCID:PMC123456", {}), row("pmcid:pmc123456", {})];
    for (const rows of [doiRows, pmcidRows]) {
      expect(importSchema.safeParse({ version: 1, rows }).success).toBe(false);
      expect(draftSchema.safeParse({ version: 1, rows }).success).toBe(false);
    }
    expect(poolingIssues(doiRows, "estimate", "MD", true)).toContain("Include 2–4 distinct selected studies.");
    expect(findImportConflicts(
      { "DOI:10.1000/Example": row("DOI:10.1000/Example", { outcome: "Existing data" }) },
      [row("doi:10.1000/example", { outcome: "Incoming data" })],
    )).toEqual(["doi:10.1000/example"]);
  });

  it("normalizes bare PMC identifiers to the same identity as PMCID labels", () => {
    const bare = row("PMC123456", {});
    const labeled = row("PMCID:PMC123456", {});
    const lowerBare = row("pmc123456", {});
    for (const rows of [[bare, labeled], [bare, lowerBare]]) {
      expect(importSchema.safeParse({ version: 1, rows }).success).toBe(false);
      expect(draftSchema.safeParse({ version: 1, rows }).success).toBe(false);
      expect(poolingIssues(rows, "estimate", "MD", true)).toContain("Include 2–4 distinct selected studies.");
    }
    expect(findImportConflicts(
      { "PMC123456": row("PMC123456", { outcome: "Existing data" }) },
      [row("PMCID:PMC123456", { outcome: "Incoming data" })],
    )).toEqual(["PMCID:PMC123456"]);
  });

  it("treats DOI resolver URLs as the same publication identity as DOI labels", () => {
    const doiRows = [row("DOI:10.1000/Example", {}), row("https://doi.org/10.1000/example", {})];
    const dxRows = [row("doi:10.1000/example", {}), row("https://dx.doi.org/10.1000/Example", {})];
    for (const rows of [doiRows, dxRows]) {
      expect(importSchema.safeParse({ version: 1, rows }).success).toBe(false);
      expect(draftSchema.safeParse({ version: 1, rows }).success).toBe(false);
    }
    expect(findImportConflicts(
      { "DOI:10.1000/Example": row("DOI:10.1000/Example", { outcome: "Existing data" }) },
      [row("https://doi.org/10.1000/example", { outcome: "Incoming data" })],
    )).toEqual(["https://doi.org/10.1000/example"]);
  });
  it("treats bare DOI values as the same identity as DOI labels and resolver URLs", () => {
    const aliases = [
      row("10.1000/Example", {}),
      row("DOI:10.1000/example", {}),
      row("https://doi.org/10.1000/example", {}),
      row("https://dx.doi.org/10.1000/Example", {}),
    ];
    for (const [left, right] of [[0, 1], [0, 2], [0, 3], [1, 2]] as const) {
      const rows = [aliases[left]!, aliases[right]!];
      expect(importSchema.safeParse({ version: 1, rows }).success).toBe(false);
      expect(draftSchema.safeParse({ version: 1, rows }).success).toBe(false);
      expect(poolingIssues(rows, "estimate", "MD", true)).toContain("Include 2–4 distinct selected studies.");
    }
    expect(findImportConflicts(
      { "10.1000/Example": row("10.1000/Example", { outcome: "Existing data" }) },
      [row("DOI:10.1000/example", { outcome: "Incoming data" })],
    )).toEqual(["DOI:10.1000/example"]);
  });
  it("sets an import file limit large enough for retained draft exports", () => {
    expect(MAX_IMPORT_FILE_BYTES).toBe(2_000_000);
  });
  it("enforces the local draft row limit without silently truncating saved data", () => {
    expect(isDraftRowCountSupported(0)).toBe(true);
    expect(isDraftRowCountSupported(1000)).toBe(true);
    expect(isDraftRowCountSupported(1001)).toBe(false);
    expect(isDraftRowCountSupported(-1)).toBe(false);
    expect(isDraftRowCountSupported(1.5)).toBe(false);
  });
  it("detects cross-tab draft changes without treating an unchanged snapshot as a conflict", () => {
    expect(draftSnapshotMatches(null, null)).toBe(true);
    expect(draftSnapshotMatches("saved-v1", "saved-v1")).toBe(true);
    expect(draftSnapshotMatches("saved-v2", "saved-v1")).toBe(false);
    expect(draftSnapshotMatches(null, "saved-v1")).toBe(false);
    expect(draftSnapshotMatches("saved-v1", null)).toBe(false);
  });
  it("detects scoped draft changes and clear-all storage events", () => {
    expect(isRelevantDraftStorageEvent("medresearch.extraction.v1.user-1", "medresearch.extraction.v1.user-1")).toBe(true);
    expect(isRelevantDraftStorageEvent("medresearch.extraction.v1.user-1", null)).toBe(true);
    expect(isRelevantDraftStorageEvent("medresearch.extraction.v1.user-1", "medresearch.extraction.v1.user-2")).toBe(false);
    expect(isRelevantDraftStorageEvent(null, null)).toBe(false);
  });
  it("exports all retained draft rows while refreshing currently visible edits", () => {
    const older = row("older-study", { outcome: "Previously extracted" });
    const current = row("current-study", { outcome: "Old value" });
    const edited = { ...current, outcome: "Current edit" };
    const merged = mergeDraftRows({ [older.pmid]: older, [current.pmid]: current }, [edited]);
    expect(merged).toHaveLength(2);
    expect(merged.find((item) => item.pmid === "older-study")?.outcome).toBe("Previously extracted");
    expect(merged.find((item) => item.pmid === "current-study")?.outcome).toBe("Current edit");
  });
  it("round-trips retained draft rows beyond the currently visible four-study selection", () => {
    const fiveRows = Array.from({ length: 5 }, (_, index) => row(`draft-${index + 1}`, {}));
    expect(draftSchema.safeParse({ version: 1, rows: fiveRows }).success).toBe(true);
    expect(importSchema.safeParse({ version: 1, rows: fiveRows }).success).toBe(true);
    const maximumRows = Array.from({ length: 1000 }, (_, index) => row(`draft-${index + 1}`, {}));
    expect(importSchema.safeParse({ version: 1, rows: maximumRows }).success).toBe(true);
    expect(importSchema.safeParse({ version: 1, rows: [...maximumRows, row("draft-1001", {})] }).success).toBe(false);
  });
  it("preserves imported provenance when recording verification attestations", () => {
    const imported = row("imported-1", { provenance: "imported" });
    const verified = updateVerifiedRow(imported, "verified", true);
    const independent = updateVerifiedRow(verified, "independent", true);
    const compatible = updateVerifiedRow(independent, "compatible", true);
    expect(compatible.provenance).toBe("imported");
    expect(compatible.verified).toBe(true);
    expect(compatible.independent).toBe(true);
    expect(compatible.compatible).toBe(true);
  });
  it("marks edited imported values as user-entered and clears prior attestations", () => {
    const imported = row("imported-2", { provenance: "imported", verified: true, independent: true, compatible: true });
    const edited = updateVerifiedRow(imported, "estimate", "0.42");
    expect(edited.provenance).toBe("user-entered");
    expect(edited.verified).toBe(false);
    expect(edited.independent).toBe(false);
    expect(edited.compatible).toBe(false);
  });
  it("accepts only HTTPS source URLs without embedded credentials", () => {
    expect(safeSourceUrl("https://example.org/article")).toBe("https://example.org/article");
    expect(safeSourceUrl("http://example.org/article")).toBeNull();
    expect(safeSourceUrl("javascript:alert(1)")).toBeNull();
    expect(safeSourceUrl("data:text/html,unsafe")).toBeNull();
    expect(safeSourceUrl("https://user:pass@example.org/article")).toBeNull();
    expect(safeSourceUrl("not a URL")).toBeNull();
  });
  it("rejects unsupported versions, extra keys and non-string numeric fields on import", () => {
    const valid = row("schema-1", {});
    expect(importSchema.safeParse({ version: 2, rows: [valid] }).success).toBe(false);
    expect(importSchema.safeParse({ version: 1, rows: [valid], extra: true }).success).toBe(false);
    expect(importSchema.safeParse({ version: 1, rows: [{ ...valid, estimate: 0.25 }] }).success).toBe(false);
  });
  it("validates imports and preserves explicit provenance", () => {
    expect(importSchema.safeParse({ version: 1, rows: [row("1", { provenance: "imported" })] }).success).toBe(true);
    expect(importSchema.safeParse({ version: 1, rows: [{ pmid: "1", pValue: ".01" }] }).success).toBe(false);
  });
it("pools Hedges g across three continuous studies", () => {
  const rows = [
    row("1", {
      nTreatment: "40",
      meanTreatment: "10",
      sdTreatment: "2",
      nControl: "40",
      meanControl: "8",
      sdControl: "2",
    }),
    row("2", {
      nTreatment: "35",
      meanTreatment: "12",
      sdTreatment: "3",
      nControl: "35",
      meanControl: "10",
      sdControl: "3",
    }),
    row("3", {
      nTreatment: "50",
      meanTreatment: "9",
      sdTreatment: "2",
      nControl: "50",
      meanControl: "8",
      sdControl: "2",
    }),
  ];

  const fixed = poolStudies(
    rows, "continuous", "SMD", "fixed",
    "Three-study SMD validation fixture"
  );

  expect(fixed.estimate).toBeCloseTo(0.6921970944564492, 8);
  expect(fixed.Q).toBeCloseTo(2.528782575461845, 8);
  expect(fixed.I2).toBeCloseTo(20.910559120143834, 7);
  expect(fixed.tau2).toBeCloseTo(0.013744937148599555, 8);

  const random = poolStudies(
    rows, "continuous", "SMD", "random",
    "Three-study random-effects validation fixture"
  );

  expect(random.estimate).toBeCloseTo(0.6976152157653919, 8);
  expect(random.se).toBeCloseTo(0.14750788192001557, 8);
  expect(random.ciMethod).toBe("modified-hartung-knapp-dl");
  expect(random.hkQ).toBeCloseTo(0.9906747119532656, 8);
  expect(random.lower).toBeCloseTo(0.06294002496267559, 8);
  expect(random.upper).toBeCloseTo(1.332290406568108, 8);

  expect(
    random.included.reduce((sum, study) => sum + study.weight, 0)
  ).toBeCloseTo(100, 8);
});
});
                                                                                                             


describe("extraction publication identity binding", () => {
  const publication = {
    pmid: "123456",
    title: "Original title",
    doi: "10.1000/original",
    metadataConflicts: [],
    sourceReferences: [{ provider: "PubMed" as const, identifierType: "pmid" as const, identifier: "123456" }],
  };

  it("produces a stable identity for the same source record", () => {
    expect(studyExtractionIdentity(publication)).toBe(studyExtractionIdentity({ ...publication }));
  });

  it("changes identity when title or DOI changes under the same PMID", () => {
    const original = studyExtractionIdentity(publication);
    expect(studyExtractionIdentity({ ...publication, title: "Different title" })).not.toBe(original);
    expect(studyExtractionIdentity({ ...publication, doi: "10.1000/different" })).not.toBe(original);
  });

  it("changes identity when provenance or conflict status changes", () => {
    const original = studyExtractionIdentity(publication);
    expect(studyExtractionIdentity({ ...publication, sourceReferences: [{ provider: "Crossref" as const, identifierType: "doi" as const, identifier: "10.1000/original" }] })).not.toBe(original);
    expect(studyExtractionIdentity({ ...publication, metadataConflicts: ["title"] })).not.toBe(original);
  });

  it("creates new empty extraction rows bound to the supplied publication identity", () => {
    const identity = studyExtractionIdentity(publication);
    expect(emptyVerifiedRow(publication.pmid, identity)).toMatchObject({ pmid: publication.pmid, publicationIdentity: identity });
  });

  it("sanitizes imported rows so imported identity cannot attest current publication provenance", () => {
    const imported = sanitizeImportedRow({ ...emptyVerifiedRow("123456"), publicationIdentity: "old-identity", verified: true, independent: true, compatible: true });
    expect(imported.publicationIdentity).toBe("");
    expect(imported.verified).toBe(false);
    expect(imported.independent).toBe(false);
    expect(imported.compatible).toBe(false);
  });
});


describe("publication identity persistence in extraction drafts", () => {
  const identity = studyExtractionIdentity({
    pmid: "654321",
    title: "Persisted publication",
    doi: "10.1000/persisted",
    metadataConflicts: [],
    sourceReferences: [{ provider: "PubMed", identifierType: "pmid", identifier: "654321" }],
  });

  it("preserves the publication identity through draft validation and restoration", () => {
    const row = { ...emptyVerifiedRow("654321", identity), outcome: "Persisted outcome", estimate: "1.2" };
    const parsed = draftSchema.parse({ version: 1, rows: [row] });
    const restored = recordsFromDraftRows(parsed.rows as VerifiedRow[]);
    expect(restored["654321"]?.publicationIdentity).toBe(identity);
    expect(restored["654321"]?.outcome).toBe("Persisted outcome");
    expect(restored["654321"]?.estimate).toBe("1.2");
  });

  it("marks legacy drafts without a publication identity as unbound", () => {
    const { publicationIdentity: _removed, ...legacyRow } = emptyVerifiedRow("654321", identity);
    const parsed = draftSchema.parse({ version: 1, rows: [legacyRow] });
    expect(parsed.rows[0]?.publicationIdentity).toBe("");
  });
});
