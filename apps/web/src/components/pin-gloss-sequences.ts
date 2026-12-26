import type { GlossCueStep } from './GlossStepperCard';

export const PIN_GLOSS_SEQUENCES: Record<string, readonly GlossCueStep[]> = {
  'jwst-primary': [
    { label: 'Primary Mirror', gloss: '18 GOLD HEXAGON MIRROR' },
    { label: 'Beryllium', gloss: 'fs-B-E-R-Y-L-L-I-U-M COLD METAL' },
    { label: 'Infrared', gloss: 'COLLECT FAINT IR STARLIGHT' },
  ],
  'jwst-secondary': [
    { label: 'Tripod Struts', gloss: '3 CARBON STRUTS HOLD FRONT' },
    { label: 'Secondary Fold', gloss: 'CONVEX MIRROR BOUNCE BACK' },
    { label: 'Optical Path', gloss: 'GUIDE BEAM TO AFT OPTICS' },
  ],
  'jwst-aos': [
    { label: 'Aft Optics', gloss: 'BEHIND MAIN MIRROR FOCUS' },
    { label: 'NIRCam & MIRI', gloss: 'fs-N-I-R-C-A-M + fs-M-I-R-I' },
    { label: 'Cryogenic Cold', gloss: 'STABLE NEAR 40 KELVIN' },
  ],
  'jwst-sunshield': [
    { label: 'Kapton Shield', gloss: '5 LAYER fs-K-A-P-T-O-N' },
    { label: 'Thermal Drop', gloss: '380 KELVIN BLOCK SOLAR HEAT' },
    { label: 'Cold Side', gloss: 'KEEP OPTICS 40 KELVIN' },
  ],
  'dna-helicase': [
    { label: 'Helicase', gloss: 'fs-H-E-L-I-C-A-S-E UNZIP HELIX' },
    { label: 'Base Pairs', gloss: 'BREAK HYDROGEN BONDS' },
    { label: 'Fork Opens', gloss: 'Y-SHAPE REPLICATION FORK' },
  ],
  'dna-leading': [
    { label: 'DNA Pol III', gloss: 'fs-D-N-A fs-P-O-L-3 TRACK' },
    { label: 'Leading Strand', gloss: 'CONTINUOUS SMOOTH COPY' },
    { label: 'Polarity', gloss: '5-PRIME TO 3-PRIME' },
  ],
  'dna-lagging': [
    { label: 'Antiparallel', gloss: 'OPPOSITE STRAND DIRECTION' },
    { label: 'RNA Primase', gloss: 'fs-R-N-A PRIMER START' },
    { label: 'Okazaki', gloss: 'SHORT BURSTS BACKWARD' },
  ],
  'dna-ligase': [
    { label: 'DNA Ligase', gloss: 'fs-L-I-G-A-S-E SEAL NICKS' },
    { label: 'Backbone', gloss: 'JOIN PHOSPHATE BONDS' },
    { label: 'Complete', gloss: 'ONE INTACT DNA STRAND' },
  ],
};
