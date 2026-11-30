import React from 'react';
import { Globe2, Lock, Users } from 'lucide-react';
import type { StoryVisibility } from '../types/app';

interface StoryVisibilityToggleProps {
  value: StoryVisibility;
  onChange: (next: StoryVisibility) => void;
  disabled?: boolean;
}

const OPTIONS: Array<{
  value: StoryVisibility;
  label: string;
  subLabel: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    value: 'friends',
    label: 'My Friends Only',
    subLabel: 'Only your direct friends',
    icon: Lock,
  },
  {
    value: 'friends_of_friends',
    label: 'Friends of Friends',
    subLabel: 'Friends & their friends',
    icon: Globe2,
  },
];

export const StoryVisibilityToggle: React.FC<StoryVisibilityToggleProps> = ({
  value,
  onChange,
  disabled = false,
}) => {
  return (
    <fieldset className="space-y-2" disabled={disabled}>
      <legend className="sr-only">Who can see this story?</legend>
      <div className="flex w-full items-center justify-between text-xs font-bold text-slate-700 dark:text-slate-300">
        <span className="flex items-center gap-1.5">
          <Users className="h-3.5 w-3.5 text-[#1D8BF1]" />
          <span>Who can see this story?</span>
        </span>
        <span className="text-[11px] font-medium text-[#1D8BF1]">
          {value === 'friends' ? 'My Friends Only' : 'Friends of Friends'}
        </span>
      </div>

      <div
        role="radiogroup"
        aria-label="Story privacy scope"
        className="grid grid-cols-2 gap-2"
      >
        {OPTIONS.map((opt) => {
          const selected = value === opt.value;
          const Icon = opt.icon;
          const inputId = `story-visibility-${opt.value}`;
          return (
            <label
              key={opt.value}
              htmlFor={inputId}
              className={`flex min-h-[58px] cursor-pointer flex-col items-start justify-center rounded-xl border p-2.5 text-start transition-colors ${
                disabled ? 'cursor-not-allowed opacity-60' : ''
              } ${
                selected
                  ? 'border-[#1D8BF1] bg-[#1D8BF1]/10 text-slate-900 dark:text-white'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-600'
              }`}
            >
              <div className="flex w-full items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs font-bold min-w-0">
                  <Icon
                    className={`h-3.5 w-3.5 shrink-0 ${
                      selected ? 'text-[#1D8BF1]' : 'text-slate-400'
                    }`}
                  />
                  <span className="truncate">{opt.label}</span>
                </span>
                <input
                  id={inputId}
                  type="radio"
                  name="story-visibility"
                  value={opt.value}
                  checked={selected}
                  disabled={disabled}
                  onChange={() => onChange(opt.value)}
                  className="h-4 w-4 shrink-0 accent-[#1D8BF1] cursor-pointer"
                />
              </div>
              <span className="mt-1 text-[10.5px] text-slate-500 dark:text-slate-400 leading-tight">
                {opt.subLabel}
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
};
