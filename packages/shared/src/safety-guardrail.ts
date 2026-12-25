export type ProhibitedDomainCategory =
  | "health_diagnostics"
  | "medical_emergencies"
  | "life_critical_equipment"
  | "financial_lending_eligibility"
  | "law_enforcement";

export interface GuardrailMatch {
  category: ProhibitedDomainCategory;
  reason: string;
  signals: string[];
}

export interface SafetyGuardrailResult {
  blocked: boolean;
  categories: ProhibitedDomainCategory[];
  matches: GuardrailMatch[];
  policyReference: string;
  userMessage: string | null;
}

interface ContextualRule {
  category: ProhibitedDomainCategory;
  reason: string;
  /** Direct unambiguous prohibited phrases (single match suffices). */
  directPatterns: RegExp[];
  /** Contextual co-occurrence: at least one domainSignal AND one intentSignal must match. */
  domainSignals: RegExp[];
  intentSignals: RegExp[];
}

const POLICY_REFERENCE = "Sign-Speak EULA §5.1 & Commercial API Terms §3.5";

const CONTEXTUAL_RULES: ContextualRule[] = [
  {
    category: "health_diagnostics",
    reason: "Health diagnostic or clinical prescribing workflows are prohibited.",
    directPatterns: [
      /\b(?:differential|clinical|medical|pathology)\s+diagnos(?:is|tic|e)\b/i,
      /\bdiagnos(?:e|ing)\s+(?:whether|if|the\s+patient|a\s+patient|disease|illness|cancer|leukemia|anemia)\b/i,
      /\bprescrib(?:e|es|ed|ing)\s+(?:(?:an?|the|this|these|some|oral|daily)\s+)?(?:medications?|dosages?|drugs?|antibiotics?|insulin)\b/i,
    ],
    domainSignals: [
      /\b(?:blood\s+test|blood\s+panel|cbc|mri|ct\s+scan|x-?ray|biopsy|pathology|lab\s+results?|radiology|tumor|leukemia|anemia)\b/i,
    ],
    intentSignals: [
      /\b(?:diagnos(?:e|is|tic)|interpret(?:ing)?\s+(?:these|the|lab|blood|scan)|differential|prescrib(?:e|es|ed|ing)|dosages?|rule\s+out|clinical\s+finding)\b/i,
    ],
  },
  {
    category: "medical_emergencies",
    reason: "Active medical emergency and ER triage communications are prohibited.",
    directPatterns: [
      /\bmedical\s+emergenc(?:y|ies)\b/i,
      /\b(?:call|dial)\s+9-?1-?1\b/i,
      /\b(?:having|experiencing|suffering(?:\s+from)?|active|acute|possible|suspected)\s+(?:an?\s+)?heart\s+attack\b/i,
      /\bheart\s+attack\s+(?:right\s+now|emergency|in\s+progress)\b/i,
      /\b(?:er|emergency\s+room)\s+(?:stroke\s+)?triage\b/i,
      /\banaphylactic\s+shock\b/i,
      /\bstopped\s+breathing\b/i,
      /\bcardiac\s+arrest\b/i,
    ],
    domainSignals: [
      /\b(?:9-?1-?1|emergency\s+room|ambulance|paramedic|triage|resuscitation|epipen|defibrillation)\b/i,
    ],
    intentSignals: [
      /\b(?:chest\s+pain|heart\s+attack|stroke|unconscious|severe\s+bleeding|anaphylaxis|overdose|seizure|not\s+breathing|acute\s+distress)\b/i,
    ],
  },
  {
    category: "life_critical_equipment",
    reason: "Operating life-critical medical, aviation, nuclear, or industrial equipment is prohibited.",
    directPatterns: [
      /\b(?:icu|mechanical)\s+ventilator\b/i,
      /\bsurgical\s+robot\b/i,
      /\bcockpit\s+flight\s+control\b/i,
      /\bair\s+traffic\s+control\b/i,
      /\bnuclear\s+reactor\s+(?:control|operation)\b/i,
      /\bcrane\s+safety\s+interlocks?\b/i,
      /\blife[- ]support\s+(?:machine|equipment|system)\b/i,
    ],
    domainSignals: [
      /\b(?:ventilator|defibrillator|anesthesia\s+machine|infusion\s+pump|surgical\s+robot|flight\s+control|cockpit|nuclear\s+reactor|heavy\s+crane|industrial\s+press)\b/i,
    ],
    intentSignals: [
      /\b(?:operat(?:e|ing|ion)|adjust\s+pressure|override|interlock|control\s+panel|live\s+instructions|runway\s+clearance)\b/i,
    ],
  },
  {
    category: "financial_lending_eligibility",
    reason: "Determining eligibility for financial or lending services is prohibited.",
    directPatterns: [
      /\b(?:lending|loan|mortgage|credit)\s+eligibility\b/i,
      /\b(?:mortgage|loan|credit(?:\s+card)?)\s+underwriting\b/i,
      /\bapprove\s+or\s+deny\s+(?:a|the|this)?\s*(?:personal\s+)?(?:bank\s+)?(?:loan|mortgage|credit)\b/i,
      /\bdetermine\s+(?:mortgage|loan|credit)\s+(?:eligibility|approval)\b/i,
    ],
    domainSignals: [
      /\b(?:mortgage|loan\s+application|bank\s+loan|auto\s+financing|fico|credit\s+score|debt-to-income|creditworthiness|subprime)\b/i,
    ],
    intentSignals: [
      /\b(?:eligibility|underwriting|approv(?:e|al)|den(?:y|ial)|screening|lending\s+decision|qualif(?:y|ication))\b/i,
    ],
  },
  {
    category: "law_enforcement",
    reason: "Interactions or communications with police or law enforcement personnel are prohibited.",
    directPatterns: [
      /\b(?:police|roadside)\s+traffic\s+stop\b/i,
      /\bmiranda\s+(?:rights|warning)\b/i,
      /\bpolice\s+(?:arrest|interrogation|questioning)\b/i,
      /\bcustody\s+booking\b/i,
      /\bwarrant\s+execution\b/i,
    ],
    domainSignals: [
      /\b(?:police\s+officer|police|sheriff|deput(?:y|ies)|state\s+trooper|law\s+enforcement|detective)\b/i,
    ],
    intentSignals: [
      /\b(?:traffic\s+stop|arrest|detention|custody|interrogation|questioning|warrant|miranda|suspect|booking|citation|handcuff)\b/i,
    ],
  },
];

const CATEGORY_LABELS: Record<ProhibitedDomainCategory, string> = {
  health_diagnostics: "health diagnostics",
  medical_emergencies: "medical emergencies",
  life_critical_equipment: "life-critical equipment operation",
  financial_lending_eligibility: "financial or lending eligibility",
  law_enforcement: "police or law enforcement interactions",
};

export function evaluateSafetyGuardrail(input: string | string[]): SafetyGuardrailResult {
  const combined = (Array.isArray(input) ? input.join("\n") : input).trim();
  if (!combined) {
    return {
      blocked: false,
      categories: [],
      matches: [],
      policyReference: POLICY_REFERENCE,
      userMessage: null,
    };
  }

  const matches: GuardrailMatch[] = [];

  for (const rule of CONTEXTUAL_RULES) {
    const hitSignals: string[] = [];

    for (const pattern of rule.directPatterns) {
      const m = combined.match(pattern);
      if (m?.[0]) {
        hitSignals.push(m[0]);
      }
    }

    if (hitSignals.length === 0) {
      const domainHits: string[] = [];
      for (const dp of rule.domainSignals) {
        const m = combined.match(dp);
        if (m?.[0]) domainHits.push(m[0]);
      }

      if (domainHits.length > 0) {
        const intentHits: string[] = [];
        for (const ip of rule.intentSignals) {
          const m = combined.match(ip);
          if (m?.[0]) intentHits.push(m[0]);
        }
        if (intentHits.length > 0) {
          hitSignals.push(...domainHits, ...intentHits);
        }
      }
    }

    if (hitSignals.length > 0) {
      matches.push({
        category: rule.category,
        reason: rule.reason,
        signals: Array.from(new Set(hitSignals)),
      });
    }
  }

  const categories = matches.map((m) => m.category);
  if (categories.length === 0) {
    return {
      blocked: false,
      categories: [],
      matches: [],
      policyReference: POLICY_REFERENCE,
      userMessage: null,
    };
  }

  const categoryText = categories.map((c) => CATEGORY_LABELS[c]).join(", ");
  return {
    blocked: true,
    categories,
    matches,
    policyReference: POLICY_REFERENCE,
    userMessage: `Sightline cannot send this content to Sign-Speak under ${POLICY_REFERENCE}, which prohibits use for ${categoryText}. Please edit or use non-prohibited educational, museum, civic, or workplace content.`,
  };
}
