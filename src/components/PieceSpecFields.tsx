import { List, Plus } from 'lucide-react';
import { useState } from 'react';
import {
  PATCHWORK_PRESETS,
  QUICK_SIZE_AGE_OPTIONS,
  STUDIO_COLORS,
  STUDIO_PARTS,
  getColorSwatchHex,
  mergePresetAndLearnedOptions,
  sortSizeLabels,
} from '../utils/payment';

interface ColorDotProps {
  color: string;
  className?: string;
}

export function ColorDot({ color, className = 'w-3 h-3' }: ColorDotProps) {
  const hex = getColorSwatchHex(color);
  if (!hex) return null;
  return (
    <span
      aria-hidden="true"
      className={`inline-block rounded-sm border border-black/15 shrink-0 ${className}`}
      style={{ backgroundColor: hex }}
    />
  );
}

interface PieceSpecModalFieldsProps {
  part: string;
  patchwork: string;
  color: string;
  size: string;
  ageGroup?: string;
  knownParts: string[];
  knownPatchworks: string[];
  knownColors: string[];
  knownSizes?: string[];
  onChange: (patch: {
    part?: string;
    patchwork?: string;
    color?: string;
    size?: string;
    ageGroup?: string;
  }) => void;
  compact?: boolean;
}

export function PieceSpecModalFields({
  part,
  patchwork,
  color,
  size,
  ageGroup = '',
  knownParts,
  knownPatchworks,
  knownColors,
  knownSizes = [],
  onChange,
  compact = false,
}: PieceSpecModalFieldsProps) {
  const partOptions = mergePresetAndLearnedOptions(STUDIO_PARTS, knownParts);
  const colorOptions = mergePresetAndLearnedOptions(STUDIO_COLORS, knownColors);
  const sizeOptions = sortSizeLabels(
    mergePresetAndLearnedOptions(QUICK_SIZE_AGE_OPTIONS, knownSizes, false)
  );
  const patchworkOptions = mergePresetAndLearnedOptions(PATCHWORK_PRESETS, knownPatchworks);

  const trimmedSize = size.trim();
  const isBareDecimal = /^\d+(?:\.\d+)?$/.test(trimmedSize);
  const decimalYearSuggestion = isBareDecimal ? `${trimmedSize} Year` : null;

  const showLegacyAgeNote =
    Boolean(ageGroup.trim()) &&
    ageGroup.trim().toLowerCase() !== size.trim().toLowerCase();

  return (
    <div className={compact ? 'space-y-3.5' : 'space-y-4'}>
      {/* Part */}
      <div>
        <div className="flex items-center justify-between gap-2 mb-1.5">
          <label className="block text-xs font-medium text-[#5C5852]">Part</label>
          {part.trim() && (
            <button
              type="button"
              onClick={() => onChange({ part: '' })}
              className="text-[11px] text-[#8C877E] hover:text-[#121211] cursor-pointer"
            >
              Clear
            </button>
          )}
        </div>
        <div className="flex flex-wrap gap-1.5 mb-2">
          {partOptions.map((opt) => {
            const active = part.trim().toLowerCase() === opt.toLowerCase();
            return (
              <button
                key={opt}
                type="button"
                onClick={() => onChange({ part: active ? '' : opt })}
                className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#121211] text-[#F7F5F0] border-[#121211]'
                    : 'bg-[#FAF9F5] text-[#5C5852] border-[#E6E2D8] hover:border-[#C9C3B6] hover:text-[#121211]'
                }`}
              >
                {opt}
              </button>
            );
          })}
        </div>
        <input
          type="text"
          maxLength={80}
          value={part}
          onChange={(e) => onChange({ part: e.target.value })}
          placeholder="Pick above or enter custom part (e.g. Cholo Bhoto Set, Bhoto, Suruwal)"
          className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none text-sm"
        />
      </div>

      {/* Color */}
      <div>
        <div className="flex items-center justify-between gap-2 mb-1.5">
          <label className="block text-xs font-medium text-[#5C5852]">Color</label>
          {color.trim() && (
            <button
              type="button"
              onClick={() => onChange({ color: '' })}
              className="text-[11px] text-[#8C877E] hover:text-[#121211] cursor-pointer"
            >
              Clear
            </button>
          )}
        </div>
        <div className="flex flex-wrap gap-1.5 mb-2">
          {colorOptions.map((c) => {
            const active = color.trim().toLowerCase() === c.toLowerCase();
            return (
              <button
                key={c}
                type="button"
                onClick={() => onChange({ color: active ? '' : c })}
                className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#121211] text-[#F7F5F0] border-[#121211]'
                    : 'bg-[#FAF9F5] text-[#5C5852] border-[#E6E2D8] hover:border-[#C9C3B6] hover:text-[#121211]'
                }`}
              >
                <ColorDot color={c} className="w-2.5 h-2.5" />
                <span>{c}</span>
              </button>
            );
          })}
        </div>
        <input
          type="text"
          maxLength={60}
          value={color}
          onChange={(e) => onChange({ color: e.target.value })}
          placeholder="Or type custom color (e.g. Cream, Bottle Green, Peach)"
          className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none text-sm"
        />
      </div>

      {/* Patchwork / Design */}
      <div>
        <div className="flex items-center justify-between gap-2 mb-1.5">
          <label className="block text-xs font-medium text-[#5C5852]">
            Patchwork / Design
          </label>
          {patchwork.trim() && (
            <button
              type="button"
              onClick={() => onChange({ patchwork: '' })}
              className="text-[11px] text-[#8C877E] hover:text-[#121211] cursor-pointer"
            >
              Clear
            </button>
          )}
        </div>
        {patchworkOptions.length > 0 && (
          <div className="flex flex-wrap gap-1.5 mb-2">
            {patchworkOptions.map((pw) => {
              const active = patchwork.trim().toLowerCase() === pw.toLowerCase();
              return (
                <button
                  key={pw}
                  type="button"
                  onClick={() => onChange({ patchwork: active ? '' : pw })}
                  className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#121211] text-[#F7F5F0] border-[#121211]'
                      : 'bg-[#FAF9F5] text-[#5C5852] border-[#E6E2D8] hover:border-[#C9C3B6] hover:text-[#121211]'
                  }`}
                >
                  {pw}
                </button>
              );
            })}
          </div>
        )}
        <input
          type="text"
          maxLength={80}
          value={patchwork}
          onChange={(e) => onChange({ patchwork: e.target.value })}
          placeholder="e.g. Floral Patchwork, Dhaka Border, Mirror Work, Plain"
          className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none text-sm"
        />
      </div>

      {/* Unified Size / Age */}
      <div>
        <div className="flex items-center justify-between gap-2 mb-1.5">
          <label className="block text-xs font-medium text-[#5C5852]">
            Size / Age (supports decimals like 1.5 Year)
          </label>
          {size.trim() && (
            <button
              type="button"
              onClick={() => onChange({ size: '' })}
              className="text-[11px] text-[#8C877E] hover:text-[#121211] cursor-pointer"
            >
              Clear
            </button>
          )}
        </div>
        <div className="flex flex-wrap gap-1.5 mb-2">
          {sizeOptions.map((sz) => {
            const active = size.trim().toLowerCase() === sz.toLowerCase();
            return (
              <button
                key={sz}
                type="button"
                onClick={() => onChange({ size: active ? '' : sz })}
                className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#121211] text-[#F7F5F0] border-[#121211]'
                    : 'bg-[#FAF9F5] text-[#5C5852] border-[#E6E2D8] hover:border-[#C9C3B6] hover:text-[#121211]'
                }`}
              >
                {sz}
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            maxLength={60}
            value={size}
            onChange={(e) => onChange({ size: e.target.value })}
            placeholder="e.g. Newborn, 6-12M, 1.5 Year, M, Free Size"
            className="flex-1 min-w-[180px] min-h-[40px] px-3 py-1.5 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none text-sm"
          />
          {decimalYearSuggestion && (
            <button
              type="button"
              onClick={() => onChange({ size: decimalYearSuggestion })}
              className="min-h-[38px] px-3 py-1.5 rounded-xl border border-[#121211] bg-[#FAF9F5] hover:bg-[#EFECE5] text-xs font-medium text-[#121211] cursor-pointer shrink-0"
            >
              Use &ldquo;{decimalYearSuggestion}&rdquo;
            </button>
          )}
        </div>
      </div>

      {/* Preserved Legacy Age Note (only visible when an older record already has a distinct ageGroup) */}
      {showLegacyAgeNote && (
        <div>
          <label className="block text-xs font-medium text-[#5C5852] mb-1">
            Legacy Age Note
          </label>
          <input
            type="text"
            maxLength={60}
            value={ageGroup}
            onChange={(e) => onChange({ ageGroup: e.target.value })}
            placeholder="Legacy age group"
            className="w-full min-h-[38px] px-3 py-1.5 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none text-xs"
          />
        </div>
      )}
    </div>
  );
}

interface SelectOrCustomFieldProps {
  label: string;
  value: string;
  options: string[];
  placeholder: string;
  emptyLabel: string;
  maxLength?: number;
  datalistId?: string;
  onChange: (value: string) => void;
}

const CUSTOM_SENTINEL = '__STUDIO_CUSTOM__';

export function SelectOrCustomField({
  label,
  value,
  options,
  placeholder,
  emptyLabel,
  maxLength = 60,
  datalistId,
  onChange,
}: SelectOrCustomFieldProps) {
  const trimmedVal = value.trim();
  const matchesOption = options.find((o) => o.toLowerCase() === trimmedVal.toLowerCase());
  const [customMode, setCustomMode] = useState(false);

  const effectiveOptions =
    trimmedVal && !matchesOption ? [...options, trimmedVal] : options;
  const selectValue = matchesOption ?? (trimmedVal || '');

  return (
    <div>
      <div className="flex items-center justify-between gap-1 mb-1">
        <label className="block text-[11px] font-medium text-[#5C5852] truncate">{label}</label>
        {customMode ? (
          <button
            type="button"
            onClick={() => setCustomMode(false)}
            className="text-[10px] font-medium text-[#5C5852] hover:text-[#121211] inline-flex items-center gap-0.5 shrink-0 cursor-pointer"
            title="Choose from presets"
          >
            <List className="w-3 h-3" />
            <span>List</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setCustomMode(true)}
            className="text-[10px] font-medium text-[#5C5852] hover:text-[#121211] inline-flex items-center gap-0.5 shrink-0 cursor-pointer"
            title="Type custom value"
          >
            <Plus className="w-3 h-3" />
            <span>Add</span>
          </button>
        )}
      </div>

      {customMode ? (
        <input
          type="text"
          maxLength={maxLength}
          list={datalistId}
          autoFocus
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className="w-full min-h-[40px] px-2.5 py-1.5 rounded-xl border border-[#121211] bg-white focus:outline-none text-xs"
        />
      ) : (
        <select
          value={selectValue}
          onChange={(e) => {
            if (e.target.value === CUSTOM_SENTINEL) {
              setCustomMode(true);
              return;
            }
            onChange(e.target.value);
          }}
          className="w-full min-h-[40px] px-2.5 py-1.5 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none text-xs text-[#121211]"
        >
          <option value="">{emptyLabel}</option>
          {effectiveOptions.map((opt) => (
            <option key={opt} value={opt}>
              {opt}
            </option>
          ))}
          <option value={CUSTOM_SENTINEL}>+ Custom / add new...</option>
        </select>
      )}
    </div>
  );
}
