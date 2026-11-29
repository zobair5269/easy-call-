import type { StoryAuthorGroup, StoryItem } from '../types/app';

export function pruneExpiredMyStories(
  stories: StoryItem[],
  now = Date.now()
): StoryItem[] {
  let changed = false;
  const next = stories.filter((st) => {
    const keep = Number(st.expiresAt) > now;
    if (!keep) changed = true;
    return keep;
  });
  return changed ? next : stories;
}

export function pruneExpiredStoryGroups(
  groups: StoryAuthorGroup[],
  now = Date.now()
): StoryAuthorGroup[] {
  let changed = false;
  const nextGroups: StoryAuthorGroup[] = [];

  for (const grp of groups) {
    let groupStoriesChanged = false;
    const activeStories = grp.stories.filter((st) => {
      const keep = Number(st.expiresAt) > now;
      if (!keep) groupStoriesChanged = true;
      return keep;
    });

    if (activeStories.length === 0) {
      changed = true;
      continue;
    }

    if (groupStoriesChanged) {
      changed = true;
      const latestCreatedAt = activeStories.reduce(
        (max, st) => Math.max(max, Number(st.createdAt) || 0),
        0
      );
      nextGroups.push({
        ...grp,
        stories: activeStories,
        hasUnviewed: activeStories.some((st) => !st.viewedByMe),
        latestCreatedAt,
      });
    } else {
      nextGroups.push(grp);
    }
  }

  return changed ? nextGroups : groups;
}
