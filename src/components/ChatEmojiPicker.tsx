import React, { useState } from 'react';

export const QUICK_REACTION_EMOJIS = ['❤️', '👍', '😂', '😮', '😢', '🙏'];

const EMOJI_CATEGORIES: Array<{ label: string; emojis: string[] }> = [
  {
    label: 'Smileys',
    emojis: [
      '😀', '😃', '😄', '😁', '😆', '😅', '🤣', '😂',
      '🙂', '😉', '😊', '😇', '🥰', '😍', '🤩', '😘',
      '😋', '😛', '😜', '🤪', '🤨', '🧐', '🤓', '😎',
      '🥳', '😏', '😒', '😔', '😟', '😕', '🙁', '😣',
      '😖', '😫', '😩', '🥺', '😢', '😭', '😤', '😠',
      '🤯', '😳', '🥵', '🥶', '😱', '🤗', '🤔', '🤭',
      '🤫', '😴', '🤒', '🤕', '🤢', '🤧',
    ],
  },
  {
    label: 'Gestures & Hearts',
    emojis: [
      '👍', '👎', '👌', '✌️', '🤞', '🤟', '🤘', '🤙',
      '👋', '🤚', '✋', '👏', '🙌', '👐', '🤝', '🙏',
      '💪', '❤️', '🧡', '💛', '💚', '💙', '💜', '🖤',
      '🤍', '💔', '❤️‍🔥', '💕', '💞', '💓', '💗', '💖',
      '💯', '🔥', '✨', '🎉', '🎊', '🎁', '🏆', '⭐',
    ],
  },
  {
    label: 'Daily & Travel',
    emojis: [
      '📱', '☎️', '💻', '📷', '🎥', '🎤', '🎧', '🔔',
      '🏠', '🚗', '🚕', '🚌', '✈️', '🚀', '⏰', '📅',
      '☕', '🍵', '🍔', '🍕', '🍰', '🍉', '🌹', '🌸',
      '☀️', '🌙', '⛈️', '❄️', '✅', '❌', '⚠️', '💬',
    ],
  },
];

interface ChatEmojiPickerProps {
  onSelect: (emoji: string) => void;
}

export const ChatEmojiPicker: React.FC<ChatEmojiPickerProps> = ({ onSelect }) => {
  const [tabIdx, setTabIdx] = useState(0);

  return (
    <div className="w-72 sm:w-80 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
      <div className="flex border-b border-slate-100 dark:border-slate-800 px-2 pt-1.5 gap-1">
        {EMOJI_CATEGORIES.map((cat, idx) => (
          <button
            key={cat.label}
            type="button"
            onClick={() => setTabIdx(idx)}
            className={`px-2.5 py-1.5 text-[11px] font-semibold rounded-t-lg transition-colors whitespace-nowrap ${
              tabIdx === idx
                ? 'bg-sky-50 dark:bg-sky-950/60 text-[#0088FF] border-b-2 border-[#0088FF]'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            {cat.label}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-8 gap-1 p-2.5 max-h-52 overflow-y-auto">
        {EMOJI_CATEGORIES[tabIdx].emojis.map((emoji) => (
          <button
            key={emoji}
            type="button"
            onClick={() => onSelect(emoji)}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-lg hover:bg-slate-100 dark:hover:bg-slate-800 active:scale-90 transition-transform"
          >
            {emoji}
          </button>
        ))}
      </div>
    </div>
  );
};
