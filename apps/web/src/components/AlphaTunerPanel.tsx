import '../styles/dialogs.css';
import type { AlphaMattePresetId, AlphaTunerParams } from '../state/types';

export interface AlphaTunerPanelProps {
  alphaTuner: AlphaTunerParams;
  onChangeAlphaTunerParam: (
    key: 'alphaLow' | 'alphaHigh' | 'despillStrength',
    value: number,
  ) => void;
  onApplyAlphaPreset: (preset: AlphaMattePresetId) => void;
}

export function AlphaTunerPanel({
  alphaTuner,
  onChangeAlphaTunerParam,
  onApplyAlphaPreset,
}: AlphaTunerPanelProps) {
  return (
    <div
      id="alpha-tuner-panel"
      data-testid="alpha-tuner-panel"
      className="alpha-tuner-panel"
    >
      <div className="alpha-preset-row" role="group" aria-label="Alpha matte presets">
        <button
          type="button"
          className="alpha-preset-btn"
          aria-pressed={alphaTuner.preset === 'dark_studio'}
          onClick={() => onApplyAlphaPreset('dark_studio')}
        >
          Dark Studio
        </button>
        <button
          type="button"
          className="alpha-preset-btn"
          aria-pressed={alphaTuner.preset === 'bright_pdf'}
          onClick={() => onApplyAlphaPreset('bright_pdf')}
        >
          Bright PDF
        </button>
        <button
          type="button"
          className="alpha-preset-btn"
          aria-pressed={alphaTuner.preset === 'solid_21'}
          onClick={() => onApplyAlphaPreset('solid_21')}
        >
          21:1 Solid
        </button>
      </div>

      <label className="alpha-slider-row">
        <span className="alpha-slider-head">
          <span>Alpha Low</span>
          <span className="tabular-nums">{alphaTuner.alphaLow.toFixed(2)}</span>
        </span>
        <input
          type="range"
          min={0}
          max={0.4}
          step={0.01}
          value={alphaTuner.alphaLow}
          onChange={(e) => onChangeAlphaTunerParam('alphaLow', Number(e.target.value))}
        />
      </label>

      <label className="alpha-slider-row">
        <span className="alpha-slider-head">
          <span>Alpha High</span>
          <span className="tabular-nums">{alphaTuner.alphaHigh.toFixed(2)}</span>
        </span>
        <input
          type="range"
          min={0.55}
          max={1}
          step={0.01}
          value={alphaTuner.alphaHigh}
          onChange={(e) => onChangeAlphaTunerParam('alphaHigh', Number(e.target.value))}
        />
      </label>

      <label className="alpha-slider-row">
        <span className="alpha-slider-head">
          <span>Despill</span>
          <span className="tabular-nums">
            {Math.round(alphaTuner.despillStrength * 100)}%
          </span>
        </span>
        <input
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={alphaTuner.despillStrength}
          onChange={(e) => onChangeAlphaTunerParam('despillStrength', Number(e.target.value))}
        />
      </label>
    </div>
  );
}
