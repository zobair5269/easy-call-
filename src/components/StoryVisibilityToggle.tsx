import React from 'react';
import { Check, Globe2, Lock, Users } from 'lucide-react';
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
    label: 'Friends',
    subLabel: 'ফ্রেন্ড · Only your friends',
    icon: Lock,
  },
  {
    value: 'friends_of_friends',
    label: 'Friends of Friends',
    subLabel: 'ফ্রেন্ডস অফ ফ্রেন্ড · Extended circle',
    icon: Globe2,
  },
];

export const StoryVisibilityToggle: React.FC<StoryVisibilityToggleProps> = ({
  value,
  onChange,
  disabled = false,
}) => {
  return (
    <div className="space-y-2">
      <label className="flex items-center justify-between text-xs font-bold text-slate-700 dark:text-slate-300">
        <span className="flex items-center gap-1.5">
          <Users className="h-3.5 w-3.5 text-[#1D8BF1]" />
          <span>Who can see this story?</span>
        </span>
        <span className="text-[11px] font-medium text-[#1D8BF1]">
          {value === 'friends' ? 'Friends' : 'Friends of Friends'}
        </span>
      </label>

      <div
        role="radiogroup"
        aria-label="Story visibility"
        className="grid grid-cols-2 gap-2"
      >
        {OPTIONS.map((opt) => {
          const selected = value === opt.value;
          const Icon = opt.icon;
          return (
            <button
              key={opt.value}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={disabled}
              onClick={() => onChange(opt.value)}
              className={`flex flex-col items-start rounded-xl border p-2.5 text-start transition-colors disabled:opacity-60 ${
                selected
                  ? 'border-[#1D8BF1] bg-[#1D8BF1]/10 text-slate-900 dark:text-white'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-600'
              }`}
            >
              <div className="flex w-full items-center justify-between gap-1.5">
                <span className="flex items-center gap-1.5 text-xs font-bold">
                  <Icon
                    className={`h-3.5 w-3.5 shrink-0 ${
                      selected ? 'text-[#1D8BF1]' : 'text-slate-400'
                    }`}
                  />
                  <span>{opt.label}</span>
                </span>
                {selected && <Check className="h-3.5 w-3.5 shrink-0 text-[#1D8BF1]" />}
              </div>
              <span className="mt-1 text-[10.5px] text-slate-500 dark:text-slate-400 leading-tight">
                {opt.subLabel}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
};
