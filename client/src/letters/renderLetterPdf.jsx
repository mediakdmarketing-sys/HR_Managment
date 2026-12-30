import { pdf } from "@react-pdf/renderer";
import { ContractDocument, MAX_DENSITY, OfferLetterDocument, ServiceLetterDocument } from "./LetterPdf";

// Offer letters should fit on 2 pages and service letters on 1. If a letter runs over,
// re-render it at the next density level (tighter spacing, slightly smaller text).
// A contract form is as long as its terms, so it is never tightened to a page count.
const PAGE_LIMIT = { offer: 2, service: 1, contract: Infinity };
const documentFor = (type) => ({ offer: OfferLetterDocument, service: ServiceLetterDocument, contract: ContractDocument })[type];

export const renderLetterPdf = async (type, props) => {
  const LetterDocument = documentFor(type);
  let normal = null;
  for (let density = 0; density <= MAX_DENSITY; density += 1) {
    let pages = 0;
    const blob = await pdf(
      <LetterDocument {...props} density={density} onPageCount={(count) => (pages = count)} />,
    ).toBlob();
    if (pages <= PAGE_LIMIT[type]) return blob;
    normal ??= blob;
  }
  // Too long even when tightened (a long address or extra clauses): keep the normal spacing.
  return normal;
};
