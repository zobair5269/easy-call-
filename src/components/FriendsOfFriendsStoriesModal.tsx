import React from 'react';
import { Play, Users, X } from 'lucide-react';
import type { StoryAuthorGroup } from '../types/app';
import { Avatar } from './Avatar';

interface FriendsOfFriendsStoriesModalProps {
  open: boolean;
  groups: StoryAuthorGroup[];
  onClose: () => void;
  onSelectAuthor: (authorId: string) => void;
}

function formatFolderAgo(ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'Just now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h ago`;
}

export const FriendsOfFriendsStoriesModal: React.FC<FriendsOfFriendsStoriesModalProps> = ({
  open,
  groups,
  onClose,
  onSelectAuthor,
}) => {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-t-3xl sm:rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden max-h-[82vh] flex flex-col"
      >
        <div className="flex items-center justify-between gap-3 px-4 py-3.5 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-9 w-9 items-center justify-center rounded-full bg-sky-50 dark:bg-sky-950/60 text-[#1D8BF1] shrink-0">
              <Users className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-900 dark:text-white truncate">
                Friends of Friends
              </h2>
              <p className="text-[11.5px] text-slate-500 dark:text-slate-400 truncate">
                {groups.length} {groups.length === 1 ? 'person' : 'people'} shared stories
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {groups.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onSelectAuthor(groups[0].author.id);
                }}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-[#1D8BF1] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1979D2]"
              >
                <Play className="h-3.5 w-3.5 fill-white" />
                <span>Watch All</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="flex h-9 w-9 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/80 p-2">
          {groups.length === 0 ? (
            <p className="py-12 text-center text-sm text-slate-500 dark:text-slate-400">
              No Friends of Friends stories right now.
            </p>
          ) : (
            groups.map((grp) => {
              const unviewedCount = grp.stories.filter((s) => !s.viewedByMe).length;
              const hasUnviewed = unviewedCount > 0;
              return (
                <button
                  key={grp.author.id}
                  type="button"
                  onClick={() => {
                    onClose();
                    onSelectAuthor(grp.author.id);
                  }}
                  className="flex w-full min-h-[60px] items-center justify-between gap-3 rounded-2xl px-3 py-2.5 text-start hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className={`relative rounded-full shrink-0 ${
                        hasUnviewed
                          ? 'p-[2px] ring-2 ring-[#22C55E] ring-offset-1 dark:ring-offset-slate-900'
                          : 'p-[2px] ring-2 ring-slate-300 dark:ring-slate-600 ring-offset-1 dark:ring-offset-slate-900'
                      }`}
                    >
                      <Avatar
                        src={grp.author.avatarUrl}
                        name={grp.author.displayName || grp.author.phoneE164 || 'User'}
                        size="md"
                      />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                        {grp.author.displayName || grp.author.phoneE164 || 'User'}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        {grp.stories.length} {grp.stories.length === 1 ? 'story' : 'stories'} ·{' '}
                        {formatFolderAgo(grp.latestCreatedAt)}
                      </p>
                    </div>
                  </div>
                  <span
                    className={`text-xs font-semibold shrink-0 ${
                      hasUnviewed
                        ? 'text-[#22C55E]'
                        : 'text-slate-400 dark:text-slate-500'
                    }`}
                  >
                    {hasUnviewed ? `${unviewedCount} new` : 'Viewed'}
                  </span>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
