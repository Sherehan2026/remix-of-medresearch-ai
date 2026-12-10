import { describe, expect, it } from "vitest";
import { emptyVerifiedRow, importSchema, normalizeImportedRow, poolStudies, poolingIssues, studyEffect, type VerifiedRow} from "@/lib/meta-analysis";
function legacyV1Row(value: VerifiedRow) { const { participantPopulation, sampleSource, unitOfAnalysis, ...legacy } = value; return legacy; }
function row(pmid: string, values: Partial<VerifiedRow>): VerifiedRow {
  return { ...emptyVerifiedRow(pmid), outcome: "Outcome", definition: "Same definition", units: "points", population: "Adults", participantPopulation: values.participantPopulation ?? values.population ?? "Adults enrolled in the trial", sampleSource: "Participant-level clinical measurements", unitOfAnalysis: "Individual participant", intervention: "Treatment", comparator: "Control", followUp: "12 weeks", design: "Parallel randomized trial", sourceUrl: "https://example.org/publication", sourceLocation: "Table 2", sourceQuote: "Verified unit-test fixture, not a clinical record", verified: true, independent: true, compatible: true, ...values };
}
const estimates: [VerifiedRow, VerifiedRow, VerifiedRow] = [row("1", { estimate: ".2", se: ".2" }), row("2", { estimate: ".5", se: ".3" }), row("3", { estimate: "-.1", se: ".25" })];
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
  it("blocks animal, laboratory, cell-line and isolated-tissue populations from clinical pooling", () => {
    const populations = [
      "Mouse model", "Rats with induced disease", "Non-human primates",
      "In vitro cell culture", "Human cell lines", "Organoid model",
      "Isolated human tissue", "Human tissue explants", "Ex vivo tissue samples",
      "Preclinical animal model", "Zebrafish model",
    ];
    for (const population of populations) {
      const rows = [
        row("preclinical-1", { population, estimate: "1", se: "0.2" }),
        row("preclinical-2", { population, estimate: "1.2", se: "0.3" }),
      ];
      expect(poolingIssues(rows, "estimate", "MD", true).join(" ")).toContain("cannot enter this clinical two-arm pooling workflow");
      expect(() => poolStudies(rows, "estimate", "MD", "fixed", "Preclinical exclusion fixture")).toThrow("cannot enter this clinical two-arm pooling workflow");
    }
  });

  it("requires an explicit human participant population for clinical pooling", () => {
    const rows = [
      row("unknown-pop-1", { population: "Biological samples", estimate: "1", se: "0.2" }),
      row("unknown-pop-2", { population: "Laboratory specimens", estimate: "1.2", se: "0.3" }),
    ];
    expect(poolingIssues(rows, "estimate", "MD", true).join(" ")).toContain("identify an explicit human participant population");
    expect(() => poolStudies(rows, "estimate", "MD", "fixed", "Unknown population exclusion fixture")).toThrow("identify an explicit human participant population");
  });

  it("does not classify clinical patients with biopsy samples as preclinical", () => {
    const rows = [
      row("biopsy-1", { population: "Patients undergoing diagnostic tissue biopsy", estimate: "1", se: "0.2" }),
      row("biopsy-2", { population: "Human participants with surgical tissue specimens", estimate: "1.2", se: "0.3" }),
    ];
    expect(poolingIssues(rows, "estimate", "MD", true)).toEqual([]);
  });

  it("does not treat patient-derived or possessive specimen wording alone as proof of a participant population", () => {
    const specimenOnlyLabels = [
      "Patient-derived specimens",
      "Patient-derived serum samples",
      "Patient samples",
      "Patients' tissue samples",
      "Patient's serum",
      "Patients blood specimens",
      "Patient biopsy samples",
    ];
    const rows = specimenOnlyLabels.map((population, index) =>
      row(`specimen-${index + 1}`, { population, estimate: "1", se: "0.2" })
    );
    expect(poolingIssues(rows, "estimate", "MD", true).join(" ")).toContain("identify an explicit human participant population");
    expect(() => poolStudies(rows, "estimate", "MD", "fixed", "Specimen-only population wording")).toThrow("identify an explicit human participant population");
  });

  it("allows explicit participant populations alongside patient-derived sample descriptions", () => {
    const rows = [
      row("specimen-participants-1", { population: "Adults with target condition; patient-derived specimens", estimate: "1", se: "0.2" }),
      row("specimen-participants-2", { population: "Human participants with patient-derived serum samples", estimate: "1.2", se: "0.3" }),
    ];
    expect(poolingIssues(rows, "estimate", "MD", true)).toEqual([]);
  });

  it("continues to allow explicitly identified human clinical populations", () => {
    const rows = [
      row("human-pop-1", { population: "Adults with the target condition", estimate: "1", se: "0.2" }),
      row("human-pop-2", { population: "Human participants aged 18 years and older", estimate: "1.2", se: "0.3" }),
    ];
    expect(poolingIssues(rows, "estimate", "MD", true)).toEqual([]);
  });

  it("blocks secondary publications, guidelines, protocols and case-only reports from pooling", () => {
    const designs = [
      "Systematic review", "Scoping review", "Umbrella review", "Narrative literature review",
      "Meta-analysis", "Rapid review", "Clinical practice guideline", "Consensus statement",
      "Editorial commentary", "Study protocol", "Research protocol", "Case report", "Case series",
    ];
    for (const design of designs) {
      const rows = [
        row("secondary-1", { design, estimate: "1", se: "0.2" }),
        row("secondary-2", { estimate: "1.2", se: "0.3" }),
      ];
      expect(poolingIssues(rows, "estimate", "MD", true).join(" ")).toContain("not supported by the current independent parallel two-arm pooling method");
      expect(() => poolStudies(rows, "estimate", "MD", "fixed", "Test excluded publication type")).toThrow("not supported by the current independent parallel two-arm pooling method");
    }
  });

  it("blocks unsupported dependent or multi-arm designs from independent two-arm pooling", () => {
    const designs = ["Cluster randomized trial", "Crossover trial", "Paired study", "Split-mouth randomized trial", "Repeated-measures study", "Multi-arm randomized trial", "Three-arm randomized trial", "Time-to-event analysis", "Survival analysis", "Overlapping cohorts", "Before-after study", "Before/after study", "Pre-post intervention study", "Pretest-posttest design", "Matched-pair study", "Matched pairs cohort", "Single-arm trial", "Single arm study", "One-group intervention study", "Within-subjects randomized study"];
    for (const design of designs) {
      const rows = [
        row("design-1", { design, estimate: "1", se: "0.2" }),
        row("design-2", { estimate: "1.2", se: "0.3" }),
      ];
      expect(poolingIssues(rows, "estimate", "MD", true).join(" ")).toContain("not supported by the current independent parallel two-arm pooling method");
      expect(() => poolStudies(rows, "estimate", "MD", "fixed", "Test unsupported design")).toThrow("not supported by the current independent parallel two-arm pooling method");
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
  it("rejects SMD calculations when the combined sample size exceeds safe integer precision", () => {
    const rowWithUnsafeCombinedN = row("unsafe-combined-n", {
      nTreatment: "9007199254740991", meanTreatment: "1", sdTreatment: "1",
      nControl: "9007199254740991", meanControl: "0", sdControl: "1",
    });
    expect(() => studyEffect(rowWithUnsafeCombinedN, "continuous", "SMD")).toThrow("Combined sample size exceeds safe integer precision");
  });
  it("rejects finite inputs whose derived variance overflows or underflows", () => {
    const hugeSd = row("huge-sd", {
      nTreatment: "2", meanTreatment: "1", sdTreatment: "1e308",
      nControl: "2", meanControl: "0", sdControl: "1",
    });
    expect(() => studyEffect(hugeSd, "continuous", "MD")).toThrow("variance must be finite and positive");
    const hugeSmd = studyEffect(hugeSd, "continuous", "SMD");
    expect(Number.isFinite(hugeSmd.y)).toBe(true);
    expect(hugeSmd.y).toBeGreaterThan(0);
    const hugeSe = row("huge-se", { estimate: "1", se: "1e308" });
    expect(() => studyEffect(hugeSe, "estimate", "MD")).toThrow("variance must be finite and positive");
  });
  it("avoids intermediate SD-square overflow when the resulting MD variance is finite", () => {
    const largeButRepresentable = row("large-md", {
      nTreatment: "9007199254740991", meanTreatment: "2", sdTreatment: "1e160",
      nControl: "9007199254740991", meanControl: "1", sdControl: "1e160",
    });
    const effect = studyEffect(largeButRepresentable, "continuous", "MD");
    expect(effect.y).toBe(1);
    expect(Number.isFinite(effect.variance)).toBe(true);
    expect(effect.variance).toBeGreaterThan(0);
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
    expect(importSchema.safeParse({ version: 1, rows: [legacyV1Row(doi), legacyV1Row(pmcid)] }).success).toBe(true);
    expect(importSchema.safeParse({ version: 1, rows: [{ ...legacyV1Row(doi), pmid: "   " }] }).success).toBe(false);
    expect(importSchema.safeParse({ version: 1, rows: [{ ...legacyV1Row(doi), pmid: "x".repeat(201) }] }).success).toBe(false);
  });
  it("accepts legacy v1 imports and preserves their old population field without inventing the separated fields", () => {
    const legacy = legacyV1Row(row("legacy-v1", { population: "Adults with target condition", estimate: "1", se: "0.2" }));
    const parsed = importSchema.parse({ version: 1, rows: [legacy] });
    const migrated = normalizeImportedRow(parsed.rows[0]!);
    expect(migrated.population).toBe("Adults with target condition");
    expect(migrated.participantPopulation).toBe("");
    expect(migrated.sampleSource).toBe("");
    expect(migrated.unitOfAnalysis).toBe("");
    expect(migrated.verified).toBe(false);
    expect(migrated.independent).toBe(false);
    expect(migrated.compatible).toBe(false);
  });

  it("accepts v2 imports with explicit participant, sample-source and analysis-unit fields", () => {
    const current = row("current-v2", {
      participantPopulation: "Adults enrolled in the clinical trial",
      sampleSource: "Venous blood specimens",
      unitOfAnalysis: "Individual participant",
      estimate: "1", se: "0.2",
    });
    const parsed = importSchema.parse({ version: 2, rows: [current] });
    const normalized = normalizeImportedRow(parsed.rows[0]!);
    expect(normalized.participantPopulation).toBe("Adults enrolled in the clinical trial");
    expect(normalized.sampleSource).toBe("Venous blood specimens");
    expect(normalized.unitOfAnalysis).toBe("Individual participant");
    expect(normalized.verified).toBe(false);
    expect(normalized.independent).toBe(false);
    expect(normalized.compatible).toBe(false);
  });

  it("does not allow legacy population text to substitute for participant population in clinical pooling", () => {
    const rows = [
      row("legacy-context-1", { population: "Adults with condition", participantPopulation: "", estimate: "1", se: "0.2" }),
      row("legacy-context-2", { population: "Adults with condition", participantPopulation: "", estimate: "1.2", se: "0.3" }),
    ];
    expect(poolingIssues(rows, "estimate", "MD", true).join(" ")).toContain("participantPopulation is missing");
    expect(poolingIssues(rows, "estimate", "MD", true).join(" ")).toContain("identify an explicit human participant population");
  });

  it("re-normalizes imported records restored from saved drafts", () => {
    const saved = row("saved-import", { provenance: "imported", verified: true, independent: true, compatible: true });
    const restored = normalizeImportedRow(saved);
    expect(restored.provenance).toBe("imported");
    expect(restored.verified).toBe(false);
    expect(restored.independent).toBe(false);
    expect(restored.compatible).toBe(false);
  });
  it("clears imported verification and eligibility attestations even when the JSON claims they are true", () => {
    const claimed = row("imported-claim", { verified: true, independent: true, compatible: true, provenance: "user-entered" });
    const imported = normalizeImportedRow(claimed);
    expect(imported.provenance).toBe("imported");
    expect(imported.verified).toBe(false);
    expect(imported.independent).toBe(false);
    expect(imported.compatible).toBe(false);
  });
  it("validates imports and preserves explicit provenance", () => {
    expect(importSchema.safeParse({ version: 1, rows: [legacyV1Row(row("1", { provenance: "imported" }))] }).success).toBe(true);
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
  it("blocks additional common before/after and pretest/posttest wording variants", () => {
    const designs = [
      "Four-arm randomized trial",
      "4-arm randomized trial",
      "4 arms randomized trial",
      "Multiple treatment arms trial",
      "Before and after study",
      "Pre and post intervention study",
      "Pretest/posttest design",
      "Pre-test/post-test study",
      "Pre-test / post-test intervention",
      "Pre-post study",
      "Within-group comparison",
      "Within group intervention study",
      "Pre-intervention / post-intervention study",
      "Pre-treatment/post-treatment study",
      "Pre-test / post-test study",
    ];
    for (const design of designs) {
      const rows = [
        row("variant-1", { design, estimate: "1", se: "0.2" }),
        row("variant-2", { design, estimate: "1.2", se: "0.3" }),
      ];
      expect(poolingIssues(rows, "estimate", "MD", true).join(" ")).toContain("not supported by the current independent parallel two-arm pooling method");
      expect(() => poolStudies(rows, "estimate", "MD", "fixed", "Test dependent before-after design")).toThrow("not supported by the current independent parallel two-arm pooling method");
    }
  });

});
                                                                                                             
