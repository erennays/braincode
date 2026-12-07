import { updateClientSettings, useClientSettings } from "../hooks/useSettings";

export type PinnedMessagesMap = Readonly<Record<string, ReadonlyArray<string>>>;

const EMPTY_PINNED_IDS: ReadonlyArray<string> = [];

export function getPinnedMessageIds(
  map: PinnedMessagesMap,
  threadKey: string | null | undefined,
): ReadonlyArray<string> {
  if (!threadKey) return EMPTY_PINNED_IDS;
  return map[threadKey] ?? EMPTY_PINNED_IDS;
}

export function isMessagePinned(
  map: PinnedMessagesMap,
  threadKey: string | null | undefined,
  messageId: string,
): boolean {
  if (!threadKey) return false;
  return (map[threadKey] ?? EMPTY_PINNED_IDS).includes(messageId);
}

export function togglePinnedMessage(
  map: PinnedMessagesMap,
  threadKey: string,
  messageId: string,
): Record<string, string[]> {
  const current = map[threadKey] ?? EMPTY_PINNED_IDS;
  const nextIds = current.includes(messageId)
    ? current.filter((id) => id !== messageId)
    : [...current, messageId];
  const next: Record<string, string[]> = {};
  for (const [key, ids] of Object.entries(map)) {
    if (key === threadKey) continue;
    if (ids.length > 0) next[key] = [...ids];
  }
  if (nextIds.length > 0) {
    next[threadKey] = nextIds;
  }
  return next;
}

export function unpinMessage(
  map: PinnedMessagesMap,
  threadKey: string,
  messageId: string,
): Record<string, string[]> {
  const current = map[threadKey];
  if (!current || !current.includes(messageId)) {
    return Object.fromEntries(
      Object.entries(map)
        .filter(([, ids]) => ids.length > 0)
        .map(([key, ids]) => [key, [...ids]]),
    );
  }
  return togglePinnedMessage(map, threadKey, messageId);
}

export function useThreadPinnedMessages(threadKey: string | null | undefined) {
  const pinnedMap = useClientSettings((settings) => settings.pinnedMessagesByThreadKey);
  const pinnedIds = getPinnedMessageIds(pinnedMap, threadKey);

  const togglePin = (messageId: string) => {
    if (!threadKey) return;
    updateClientSettings({
      pinnedMessagesByThreadKey: togglePinnedMessage(pinnedMap, threadKey, messageId),
    });
  };

  const removePin = (messageId: string) => {
    if (!threadKey) return;
    updateClientSettings({
      pinnedMessagesByThreadKey: unpinMessage(pinnedMap, threadKey, messageId),
    });
  };

  return {
    pinnedIds,
    isPinned: (messageId: string) => pinnedIds.includes(messageId),
    togglePin,
    removePin,
  };
}
