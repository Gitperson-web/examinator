// Exam format presets. Marks are per question; negative = marks deducted for a wrong answer.
export const PRESETS = [
  { id: "custom", name: "Custom / Other", duration: 60, correct: 1, wrong: 0 },
  { id: "ssc-cgl-t1", name: "SSC CGL Tier 1", duration: 60, correct: 2, wrong: 0.5 },
  { id: "ssc-chsl-t1", name: "SSC CHSL Tier 1", duration: 60, correct: 2, wrong: 0.5 },
  { id: "ssc-mts", name: "SSC MTS", duration: 90, correct: 3, wrong: 1 },
  { id: "ssc-gd", name: "SSC GD Constable", duration: 60, correct: 2, wrong: 0.25 },
  { id: "ibps-po-pre", name: "IBPS / SBI PO Prelims", duration: 60, correct: 1, wrong: 0.25, sectional: { "English Language": 20, "Quantitative Aptitude": 20, "Reasoning Ability": 20 } },
  { id: "ibps-clerk-pre", name: "IBPS / SBI Clerk Prelims", duration: 60, correct: 1, wrong: 0.25, sectional: { "English Language": 20, "Numerical Ability": 20, "Reasoning Ability": 20 } },
  { id: "rrb-ntpc", name: "RRB NTPC CBT", duration: 90, correct: 1, wrong: 1 / 3 },
  { id: "rrb-group-d", name: "RRB Group D", duration: 90, correct: 1, wrong: 1 / 3 },
  { id: "upsc-pre-gs", name: "UPSC Prelims GS Paper 1", duration: 120, correct: 2, wrong: 2 / 3 },
  { id: "upsc-csat", name: "UPSC CSAT", duration: 120, correct: 2.5, wrong: 0.83 },
  { id: "state-psc", name: "State PSC Prelims", duration: 120, correct: 2, wrong: 0.66 },
  { id: "cat", name: "CAT", duration: 120, correct: 3, wrong: 1, sectional: { VARC: 40, DILR: 40, QA: 40 } },
  { id: "jee-main", name: "JEE Main", duration: 180, correct: 4, wrong: 1 },
  { id: "neet", name: "NEET UG", duration: 180, correct: 4, wrong: 1 },
  { id: "ctet", name: "CTET / TET", duration: 150, correct: 1, wrong: 0 },
  { id: "defence", name: "NDA / CDS / AFCAT", duration: 120, correct: 2.5, wrong: 0.83 },
];

export const presetById = (id) => PRESETS.find((p) => p.id === id) || PRESETS[0];

/** Try to match an exam name the AI found to a preset. */
export function guessPreset(examName = "") {
  const n = examName.toLowerCase();
  const rules = [
    [/cgl/, "ssc-cgl-t1"], [/chsl/, "ssc-chsl-t1"], [/mts/, "ssc-mts"], [/\bgd\b/, "ssc-gd"],
    [/clerk/, "ibps-clerk-pre"], [/\bpo\b|probationary/, "ibps-po-pre"], [/ntpc/, "rrb-ntpc"], [/group\s*d/, "rrb-group-d"],
    [/csat/, "upsc-csat"], [/upsc|civil services/, "upsc-pre-gs"], [/psc/, "state-psc"], [/\bcat\b/, "cat"],
    [/jee/, "jee-main"], [/neet/, "neet"], [/tet/, "ctet"], [/nda|cds|afcat/, "defence"],
  ];
  for (const [re, id] of rules) if (re.test(n)) return id;
  return "custom";
}
