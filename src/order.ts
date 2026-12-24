/**
 * Moves these items together to the place in front of another one, or to the end.
 * They keep their order among themselves. Returns nothing when nothing changes.
 */
export function moveItems<T extends { id: string }>(
  items: T[],
  ids: string[],
  before: string | undefined,
): T[] | undefined {
  const moving = items.filter((item) => ids.includes(item.id));
  // In front of one that moves along means in front of what comes after it.
  let at = before === undefined ? -1 : items.findIndex((i) => i.id === before);
  while (at >= 0 && at < items.length && moving.includes(items[at])) at++;
  const next = at >= 0 ? items[at] : undefined;
  const rest = items.filter((item) => !moving.includes(item));
  const index = next ? rest.indexOf(next) : rest.length;
  const result = [...rest.slice(0, index), ...moving, ...rest.slice(index)];
  return result.some((item, i) => item !== items[i]) ? result : undefined;
}
