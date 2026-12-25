import { describe, expect, it } from "vitest";
import { extractGlossary, formatGlossaryHint } from "../src/glossary.js";

describe("Deterministic domain glossary extractor", () => {
  it("extracts acronyms, numeric rules, and multi-word technical terms from NOAA exhibit", () => {
    const result = extractGlossary({
      title: "Atmospheric Lightning Physics & DHH Readiness Diagram",
      pins: [
        {
          title: "Charge Separation",
          description:
            "Ice crystals and graupel collide inside cumulonimbus clouds monitored by NOAA and NWS.",
          glossaryTerms: ["NOAA", "NWS"],
        },
        {
          title: "Stepped Leader",
          description: "A negatively charged channel branches downward before the Return Stroke.",
        },
        {
          title: "30-30 & Visual Alert Shelter",
          description:
            "Follow the 30-30 Rule with NOAA Weather Radio strobe alerts for DHH communities.",
        },
      ],
    });

    expect(result.terms).toContain("NOAA");
    expect(result.terms).toContain("NWS");
    expect(result.terms).toContain("DHH");
    expect(result.terms).toContain("30-30");
    expect(result.terms).toContain("Charge Separation");
    expect(result.terms).toContain("Stepped Leader");
    expect(result.hint.length).toBeLessThanOrEqual(450);
    expect(result.truncated).toBe(false);
  });

  it("extracts ADA and civic proper nouns without boilerplate stopwords", () => {
    const result = extractGlossary({
      title: "U.S. Capitol & ADA 1990 Floor-Speech Civil-Rights Exhibit",
      pins: [
        {
          title: "Title II Effective Communication",
          description: "The ADA requires state and local services to provide effective communication.",
        },
        {
          title: "Title III Public Accommodations",
          description: "Senator Tom Harkin delivered an historic ASL floor address on C-SPAN.",
        },
      ],
    });

    expect(result.terms).toContain("ADA");
    expect(result.terms).toContain("ASL");
    expect(result.terms).toContain("C-SPAN");
    expect(result.terms).toContain("Title II");
    expect(result.terms).toContain("Title III");
    expect(result.terms).toContain("Tom Harkin");
    expect(result.terms).not.toContain("The");
    expect(result.terms).not.toContain("This");
  });

  it("deduplicates case-insensitively and prioritizes explicit glossary terms", () => {
    const result = extractGlossary({
      title: "West Wing Architectural Floorplan",
      extraTerms: ["Oval Office", "Leah Katz-Hernandez"],
      texts: [
        "oval office sightline leads toward the Cabinet Room and Roosevelt Room.",
        "The Oval Office is adjacent to the Press Briefing Room.",
      ],
    });

    const ovalMatches = result.terms.filter((t) => t.toLowerCase() === "oval office");
    expect(ovalMatches).toEqual(["Oval Office"]);
    expect(result.terms.indexOf("Oval Office")).toBeLessThan(3);
    expect(result.terms).toContain("Leah Katz-Hernandez");
  });

  it("enforces <= 450 character ceiling strictly without cutting mid-term", () => {
    const manyTerms = Array.from({ length: 60 }, (_, i) => `TechnicalTerm${String(i + 1).padStart(2, "0")}`);
    const result = extractGlossary({
      extraTerms: manyTerms,
    });

    expect(result.hint.length).toBeLessThanOrEqual(450);
    expect(result.truncated).toBe(true);
    expect(result.hint.endsWith(",")).toBe(false);
    // Every comma-separated entry in hint must be a complete term from the input
    const emitted = result.hint.split(", ");
    for (const item of emitted) {
      expect(manyTerms).toContain(item);
    }
  });

  it("is strictly deterministic across repeated invocations and supports custom maxLength", () => {
    const input = {
      title: "Gallaudet University Spatial Acoustics",
      texts: ["DeafSpace architecture balances FAPE, ADA, and visual sightlines across rooms."],
    };
    const first = extractGlossary(input);
    const second = extractGlossary(input);
    expect(first).toEqual(second);

    const shortHint = formatGlossaryHint(input, 40);
    expect(shortHint.length).toBeLessThanOrEqual(40);
  });
});
