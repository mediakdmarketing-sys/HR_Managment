// Pages a list that is rendered inline: the children function draws the current page and the
// page controls follow (hidden while everything fits on one page).
import Pagination from "./Pagination";
import { usePagination } from "../../utils/usePagination";

export default function PagedList({ items, noun, storageKey = "", resetKey = "", className = "!px-0 !pb-0", children }) {
  const pagination = usePagination(items, { storageKey, resetKey });
  return (
    <>
      {children(pagination.pageItems)}
      <Pagination pagination={pagination} noun={noun} className={className} />
    </>
  );
}
