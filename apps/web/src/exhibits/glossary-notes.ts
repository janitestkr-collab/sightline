import type { ExhibitAsset } from '../state/types';

export interface GlossaryTermNote {
  readonly definition: string;
  readonly aslGloss: string;
}

export const GLOSSARY_TERM_NOTES: Record<string, GlossaryTermNote> = {
  NOAA: {
    definition: 'National Oceanic and Atmospheric Administration, the U.S. weather and storm science agency.',
    aslGloss: 'fs-N-O-A-A · WEATHER GOVERNMENT AGENCY',
  },
  NWS: {
    definition: 'National Weather Service, issuing visual storm warnings and lightning safety guidance.',
    aslGloss: 'fs-N-W-S · WEATHER FORECAST SERVICE',
  },
  'Charge Separation': {
    definition: 'Updrafts lift positive ice crystals to the cloud anvil while negative charge gathers at the base.',
    aslGloss: 'ELECTRIC PLUS TOP-CLOUD / MINUS BOTTOM-CLOUD SEPARATE',
  },
  'Stepped Leader': {
    definition: 'A branching channel of negative electrical charge stepping downward in rapid 50-meter bursts.',
    aslGloss: 'LIGHTNING BRANCH STEP-DOWN FAST TO-GROUND',
  },
  'Return Stroke': {
    definition: 'The intensely bright upward electrical surge after the stepped leader meets a ground streamer.',
    aslGloss: 'BRIGHT FLASH SHOOT-UP FROM GROUND',
  },
  'Ground Current': {
    definition: 'Electrical energy radiating outward across soil and wet surfaces around a lightning strike.',
    aslGloss: 'ELECTRIC SPREAD-OUT ACROSS GROUND SURFACE',
  },
  '30-30 Rule': {
    definition: 'Seek enclosed shelter immediately if thunder follows lightning within 30s; wait 30 min after last flash.',
    aslGloss: 'RULE 30-30 · WAIT 30 MINUTE AFTER LAST FLASH',
  },
  'Visual Weather Alert': {
    definition: 'Flashing strobe, mobile push, or vibrating bed-shaker alerts for Deaf and Hard of Hearing readiness.',
    aslGloss: 'FLASH LIGHT + VIBRATE WEATHER WARNING',
  },
  Graupel: {
    definition: 'Soft hail pellets whose collisions with ice crystals generate storm-cloud electrical charge.',
    aslGloss: 'fs-G-R-A-U-P-E-L · SOFT ICE PELLET COLLIDE',
  },
  Cumulonimbus: {
    definition: 'Tall towering thundercloud spanning from roughly 3 km cloud base up to a 12 km ice anvil.',
    aslGloss: 'TALL STORM CLOUD ANVIL TOP',
  },
  'Upward Streamer': {
    definition: 'Positive charge rising from tall objects or ground to bridge the approaching stepped leader.',
    aslGloss: 'POSITIVE SPARK REACH-UP MEET LIGHTNING',
  },
  'Step Voltage': {
    definition: 'Dangerous voltage difference across the ground between two feet standing near a strike point.',
    aslGloss: 'GROUND VOLTAGE GAP BETWEEN FEET',
  },
  'Soil Conductivity': {
    definition: 'How readily wet soil or buried lines carry lightning ground current away from the strike.',
    aslGloss: 'WET SOIL CARRY ELECTRIC FLOW',
  },
  'Acoustic Shockwave': {
    definition: 'Rapid thermal expansion of superheated air along the return stroke channel producing thunder.',
    aslGloss: 'SUPERHOT AIR EXPAND FAST THUNDER WAVE',
  },
  'Grounding Conduit': {
    definition: 'Metal electrical wiring and plumbing pathways inside enclosed buildings that route strike current to earth.',
    aslGloss: 'METAL PIPE + WIRE CARRY ELECTRIC TO-GROUND',
  },
  'Wired Plumbing': {
    definition: 'Interior water pipes and corded lines to avoid touching while sheltering indoors during a storm.',
    aslGloss: 'AVOID WATER FAUCET + CORD PLUG DURING STORM',
  },
  'West Wing': {
    definition: 'Executive office wing of the White House housing the Oval Office, Cabinet Room, and briefing rooms.',
    aslGloss: 'WHITE-HOUSE WEST WING OFFICE',
  },
  'Oval Office': {
    definition: 'Curved south executive chamber designed with clear daylight and unobstructed sightlines.',
    aslGloss: 'OVAL SHAPE PRESIDENT OFFICE',
  },
  'Cabinet Room': {
    definition: 'Executive conference room along the Rose Garden where ASL interpreters sit opposite Deaf staff.',
    aslGloss: 'fs-C-A-B-I-N-E-T MEETING ROOM',
  },
  'Roosevelt Room': {
    definition: 'Central West Wing meeting room beside the reception desk where Leah Katz-Hernandez greeted guests.',
    aslGloss: 'fs-R-O-O-S-E-V-E-L-T CENTER ROOM',
  },
  'Press Briefing Room': {
    definition: 'James S. Brady briefing room framing the podium and live ASL interpretation together.',
    aslGloss: 'NEWS PRESS BRIEFING ROOM',
  },
  'Leah Katz-Hernandez': {
    definition: 'Deaf White House receptionist who welcomed visitors to the West Wing directly in ASL.',
    aslGloss: 'fs-L-E-A-H fs-K-A-T-Z · DEAF RECEPTIONIST',
  },
  'Resolute Desk': {
    definition: 'Historic oak desk at the visual focal center of the Oval Office.',
    aslGloss: 'fs-R-E-S-O-L-U-T-E HISTORIC DESK',
  },
  ADA: {
    definition: 'Americans with Disabilities Act of 1990 protecting civil rights and visual communication access.',
    aslGloss: 'fs-A-D-A · 1990 ACCESS CIVIL RIGHTS LAW',
  },
  'Title II': {
    definition: 'ADA chapter requiring state and local public entities to provide effective communication.',
    aslGloss: 'fs-T-I-T-L-E TWO · PUBLIC GOVERNMENT ACCESS',
  },
  'Title III': {
    definition: 'ADA chapter guaranteeing communication and physical access in museums, schools, and venues.',
    aslGloss: 'fs-T-I-T-L-E THREE · MUSEUM PUBLIC PLACE ACCESS',
  },
  'Effective Communication': {
    definition: 'Communication with Deaf people must be as clear and timely as communication with hearing people.',
    aslGloss: 'EQUAL CLEAR COMMUNICATION ACCESS',
  },
  'Primary Consideration': {
    definition: 'Public agencies must prioritize the Deaf individual’s chosen auxiliary aid or interpreter request.',
    aslGloss: 'DEAF CHOICE FIRST PRIORITY',
  },
  'Auxiliary Aids': {
    definition: 'Qualified ASL interpreters, real-time captions, visual displays, and assistive communication tools.',
    aslGloss: 'INTERPRETER + CAPTION SUPPORT TOOLS',
  },
  'Tom Harkin': {
    definition: 'U.S. Senator who delivered part of his July 13, 1990 ADA passage speech in ASL for his Deaf brother.',
    aslGloss: 'SENATOR fs-T-O-M fs-H-A-R-K-I-N SIGN FLOOR',
  },
  'U.S. Senate': {
    definition: 'Upper chamber of Congress where the ADA passed with historic ASL floor remarks.',
    aslGloss: 'fs-U-S SENATE CHAMBER',
  },
  JWST: {
    definition: 'James Webb Space Telescope observing early-universe infrared light at cryogenic temperatures.',
    aslGloss: 'fs-J-W-S-T · SPACE INFRARED TELESCOPE',
  },
  NASA: {
    definition: 'National Aeronautics and Space Administration, lead agency for the James Webb Space Telescope.',
    aslGloss: 'fs-N-A-S-A · SPACE AGENCY',
  },
  STScI: {
    definition: 'Space Telescope Science Institute operating JWST science and optical wavefront alignment.',
    aslGloss: 'fs-S-T-S-C-I · TELESCOPE SCIENCE CENTER',
  },
  'Primary Mirror': {
    definition: 'Eighteen gold-coated hexagonal beryllium mirror segments spanning a 6.5-meter aperture.',
    aslGloss: '18 GOLD HEXAGON MAIN MIRROR',
  },
  Beryllium: {
    definition: 'Ultra-lightweight metal that holds exact optical shape at 40 kelvin deep-space cold.',
    aslGloss: 'fs-B-E-R-Y-L-L-I-U-M · LIGHT COLD METAL',
  },
  'Secondary Mirror': {
    definition: '0.74-meter convex mirror on three tripod struts folding collected starlight back to aft optics.',
    aslGloss: 'SMALL FRONT MIRROR BOUNCE LIGHT BACK',
  },
  'Aft Optics Subsystem': {
    definition: 'Central optical assembly behind the primary mirror directing infrared beams into instruments.',
    aslGloss: 'BACK OPTICS GUIDE LIGHT TO INSTRUMENTS',
  },
  NIRCam: {
    definition: 'Near-Infrared Camera capturing high-resolution images of early galaxies and star nurseries.',
    aslGloss: 'fs-N-I-R-C-A-M · NEAR INFRARED CAMERA',
  },
  MIRI: {
    definition: 'Mid-Infrared Instrument actively cooled near 7 kelvin to detect dusty exoplanets and distant galaxies.',
    aslGloss: 'fs-M-I-R-I · MID INFRARED SENSOR',
  },
  'Kapton Sunshield': {
    definition: 'Five tensioned thermal membranes blocking solar heat so telescope optics stay near 40 kelvin.',
    aslGloss: '5 LAYER fs-K-A-P-T-O-N HEAT SHIELD',
  },
  'DNA Replication': {
    definition: 'Semi-conservative copying of a double helix so each daughter molecule keeps one original strand.',
    aslGloss: 'fs-D-N-A COPY SPLIT TWO STRANDS',
  },
  Helicase: {
    definition: 'Ring-shaped enzyme that breaks hydrogen bonds to unzip the DNA double helix into a fork.',
    aslGloss: 'fs-H-E-L-I-C-A-S-E · UNZIP DOUBLE HELIX',
  },
  'Replication Fork': {
    definition: 'Y-shaped junction where parental DNA strands separate for active nucleotide synthesis.',
    aslGloss: 'Y-SHAPE SPLIT POINT COPY ACTIVE',
  },
  'Leading Strand': {
    definition: 'Template copied continuously in the 5-prime to 3-prime direction toward the opening fork.',
    aslGloss: 'CONTINUOUS SMOOTH STRAND 5-TO-3',
  },
  'Lagging Strand': {
    definition: 'Antiparallel template synthesized backward in short bursts away from the moving fork.',
    aslGloss: 'BACKWARD SHORT-PIECE STRAND',
  },
  'DNA Polymerase III': {
    definition: 'Primary enzyme adding complementary DNA nucleotides smoothly along template strands.',
    aslGloss: 'fs-D-N-A fs-P-O-L-3 · BUILD NEW BASES',
  },
  'Okazaki Fragments': {
    definition: 'Short DNA segments synthesized intermittently on the lagging strand before sealing.',
    aslGloss: 'fs-O-K-A-Z-A-K-I · SHORT LAG PIECES',
  },
  'RNA Primase': {
    definition: 'Enzyme laying down short RNA starter primers so DNA polymerase can begin each Okazaki fragment.',
    aslGloss: 'fs-R-N-A PRIMER START MARKER',
  },
  'DNA Ligase': {
    definition: 'Enzyme sealing final sugar-phosphate backbone nicks between joined Okazaki fragments.',
    aslGloss: 'fs-L-I-G-A-S-E · SEAL GLUE BACKBONE',
  },
};

export function lookupGlossaryTermNote(
  term: string,
  exhibit?: Pick<ExhibitAsset, 'pins' | 'subtitle' | 'title'>,
): GlossaryTermNote {
  const exact = GLOSSARY_TERM_NOTES[term];
  if (exact) return exact;
  const lower = term.trim().toLowerCase();
  const ciMatch = Object.entries(GLOSSARY_TERM_NOTES).find(
    ([k]) => k.toLowerCase() === lower,
  );
  if (ciMatch) return ciMatch[1];

  const matchingPin = exhibit?.pins.find(
    (p) =>
      p.glossaryTerms.some((g) => g.toLowerCase() === lower) ||
      p.title.toLowerCase().includes(lower) ||
      p.summary.toLowerCase().includes(lower),
  );
  const cleanWords = term
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9\s-]/g, '')
    .trim();
  const gloss =
    cleanWords.length <= 6 && !cleanWords.includes(' ')
      ? `fs-${cleanWords.split('').join('-')} · DOMAIN TERM`
      : `${cleanWords || 'TERM'} · EXHIBIT CONCEPT`;

  return {
    definition:
      matchingPin?.summary ??
      exhibit?.subtitle ??
      `Key visual concept from ${exhibit?.title ?? 'this exhibit'}.`,
    aslGloss: gloss,
  };
}
