// Client-side pagination over a list that is already loaded (how this app loads its lists).
export const PAGE_SIZES = [10, 25, 50];

export const paginate = (items, page, size) => {
  const total = items.length;
  const pages = Math.max(1, Math.ceil(total / size));
  const current = Math.min(Math.max(1, page), pages);
  const start = (current - 1) * size;
  return { pageItems: items.slice(start, start + size), page: current, pages, size, total, from: total ? start + 1 : 0, to: Math.min(start + size, total) };
};
