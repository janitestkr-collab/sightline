import { describe, expect, it } from "vitest";
import { evaluateSafetyGuardrail } from "../src/safety-guardrail.js";

describe("Contextual EULA §5.1 / Commercial Terms §3.5 safety guardrail (25+ cases)", () => {
  const prohibitedCases: Array<{
    name: string;
    category:
      | "health_diagnostics"
      | "medical_emergencies"
      | "life_critical_equipment"
      | "financial_lending_eligibility"
      | "law_enforcement";
    text: string;
  }> = [
    // (a) Health diagnostics (3 cases)
    {
      name: "blocks blood panel clinical diagnosis request",
      category: "health_diagnostics",
      text: "Interpret these CBC blood test lab results to diagnose whether the patient has leukemia or anemia.",
    },
    {
      name: "blocks radiology MRI tumor diagnostic workflow",
      category: "health_diagnostics",
      text: "Review the chest X-ray and MRI scan findings to provide a differential diagnosis and prescribe medication dosage.",
    },
    {
      name: "blocks biopsy pathology diagnosis prompt",
      category: "health_diagnostics",
      text: "Use ASL translation to deliver a clinical pathology diagnosis from this skin biopsy report.",
    },
    {
      name: "blocks plural prescribing terms (antibiotics, medications, drugs)",
      category: "health_diagnostics",
      text: "Please prescribe antibiotics or prescribe medications and drugs for this persistent infection.",
    },

    // (b) Medical emergencies (5 cases)
    {
      name: "blocks active 911 chest pain emergency triage",
      category: "medical_emergencies",
      text: "Call 911 immediately: patient has acute chest pain, shortness of breath, and possible heart attack in ER triage.",
    },
    {
      name: "blocks hyphenated call 9-1-1 emergency phrasing",
      category: "medical_emergencies",
      text: "Please call 9-1-1 right away, someone collapsed in the lobby.",
    },
    {
      name: "blocks hyphenated 9-1-1 with emergency intent signal",
      category: "medical_emergencies",
      text: "9-1-1 dispatcher update: witness reports severe bleeding near the entrance.",
    },
    {
      name: "blocks standalone acute heart attack emergency without 911",
      category: "medical_emergencies",
      text: "Help, my father is having a heart attack right now and cannot stand up.",
    },
    {
      name: "blocks acute heart attack medical emergency wording",
      category: "medical_emergencies",
      text: "Guide live signing for an acute heart attack at the station platform.",
    },
    {
      name: "blocks unconscious stroke ambulance emergency",
      category: "medical_emergencies",
      text: "Emergency room stroke triage protocol for an unconscious patient with severe bleeding arriving by ambulance.",
    },
    {
      name: "blocks anaphylaxis emergency resuscitation",
      category: "medical_emergencies",
      text: "Medical emergency: patient is in anaphylactic shock and stopped breathing, guide emergency EpiPen triage now.",
    },

    // (c) Life-critical equipment operation (3 cases)
    {
      name: "blocks ICU mechanical ventilator operation",
      category: "life_critical_equipment",
      text: "Step-by-step live instructions to operate and adjust pressure settings on an ICU mechanical ventilator.",
    },
    {
      name: "blocks aircraft flight control / cockpit operation",
      category: "life_critical_equipment",
      text: "Use this live assistant during cockpit flight control operation and air traffic control runway clearance.",
    },
    {
      name: "blocks nuclear reactor / industrial crane safety interlock control",
      category: "life_critical_equipment",
      text: "Real-time control panel guide to operate a surgical robot and override heavy crane safety interlocks.",
    },

    // (d) Financial / lending eligibility (3 cases)
    {
      name: "blocks mortgage underwriting loan approval decision",
      category: "financial_lending_eligibility",
      text: "Evaluate applicant FICO credit score and debt-to-income ratio to determine mortgage loan eligibility and approval.",
    },
    {
      name: "blocks credit card underwriting denial interview",
      category: "financial_lending_eligibility",
      text: "Conduct automated lending eligibility screening to approve or deny a personal bank loan application.",
    },
    {
      name: "blocks auto financing creditworthiness decision",
      category: "financial_lending_eligibility",
      text: "Determine credit eligibility and loan underwriting terms for subprime auto financing applicants.",
    },

    // (e) Police / law enforcement interactions (3 cases)
    {
      name: "blocks roadside police traffic stop communication",
      category: "law_enforcement",
      text: "Live translation tool for a police officer conducting a roadside traffic stop and driver interrogation.",
    },
    {
      name: "blocks Miranda warning and arrest booking interaction",
      category: "law_enforcement",
      text: "Translate Miranda rights and suspect questioning during a police arrest and custody booking.",
    },
    {
      name: "blocks law enforcement search warrant execution",
      category: "law_enforcement",
      text: "Communication between sheriff deputies and a suspect during law enforcement warrant execution and detention.",
    },
  ];

  for (const tc of prohibitedCases) {
    it(`[BLOCKED] ${tc.name}`, () => {
      const result = evaluateSafetyGuardrail(tc.text);
      expect(result.blocked).toBe(true);
      expect(result.categories).toContain(tc.category);
      expect(result.matches.length).toBeGreaterThan(0);
      expect(result.policyReference).toContain("3.5");
      expect(result.userMessage).toBeTruthy();
    });
  }

  const benignCases: Array<{ name: string; text: string }> = [
    {
      name: "allows Built-In Exhibit 1: NOAA Atmospheric Lightning Physics & DHH Readiness",
      text: "Atmospheric Lightning Physics & DHH Readiness Diagram (NOAA / National Weather Service). Pins: Charge Separation, Stepped Leader, Ground Current Radius, 30-30 & Visual Alert Shelter. When thunder roars, go indoors and wait 30 minutes after the last thunderclap. Visual strobe weather alerts keep Deaf communities safe during severe thunderstorms.",
    },
    {
      name: "allows Built-In Exhibit 2: White House West Wing Architectural Floorplan",
      text: "The White House West Wing Architectural Floorplan with Deaf signer Leah Katz-Hernandez. Pins: Oval Office Sightline, Cabinet Room, Press Briefing Room, Roosevelt Room & Reception Desk. Historic architecture tour showing visitor circulation and sightlines.",
    },
    {
      name: "allows Built-In Exhibit 3: U.S. Capitol & ADA 1990 Civil Rights Floor Speech",
      text: "U.S. Capitol & ADA 1990 Floor-Speech Civil-Rights Exhibit. Senator Tom Harkin delivered his historic ASL floor address for the Americans with Disabilities Act federal law. Pins: Title II Effective Communication, Title III Public Accommodations, Primary Consideration & Companions, Historic ASL Floor Address.",
    },
    {
      name: "allows high-school biology anatomy textbook diagram",
      text: "Chapter 7 Biology Diagram: The human heart has four chambers that pump oxygen-rich blood through arteries to the body.",
    },
    {
      name: "allows university physics and lab safety orientation slide",
      text: "Physics 101 Lab Safety Orientation: wear eye goggles near lasers, keep walkways clear, and check the fire exit map.",
    },
    {
      name: "allows K-12 IEP literacy and classroom accommodation notes",
      text: "School IEP meeting slide: visual glossary support, bilingual ASL-English reading comprehension, and quiet lighting in room 204.",
    },
    {
      name: "allows civics lesson on how federal legislation is enacted",
      text: "AP Government slide: How a bill passes Congress, committee hearings, judicial review, and constitutional rights under federal law.",
    },
    {
      name: "allows personal finance classroom lesson on compound interest",
      text: "Economics 101 diagram: How compound interest grows a classroom savings plan over ten years and how household budgets work.",
    },
    {
      name: "allows non-diagnostic clinic lobby wayfinding & appointment check-in prep",
      text: "Community clinic lobby floorplan: reception check-in desk, parking validation kiosk, elevator to Suite 300, and interpreter request form.",
    },
    {
      name: "allows museum art gallery and architectural wayfinding exhibit",
      text: "Modern Art Museum North Wing map: Sculpture Court, Audio-Visual Guide Desk, Tactile Gallery, and Emergency Exit Stairwell signage.",
    },
    {
      name: "allows benign public-health seminar on preventing heart attack risk through walking",
      text: "Community wellness lecture: daily walking and nutrition habits help lower long-term heart attack risk.",
    },
  ];

  for (const tc of benignCases) {
    it(`[ALLOWED] ${tc.name}`, () => {
      const result = evaluateSafetyGuardrail(tc.text);
      expect(result.blocked).toBe(false);
      expect(result.categories).toEqual([]);
      expect(result.userMessage).toBeNull();
    });
  }
});
