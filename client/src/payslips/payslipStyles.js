// Shared by the on-screen preview and the print window, so both look identical.
// Plain class names (not Tailwind) keep the sheet white like paper in dark mode too.
export const PAYSLIP_CSS = `
.ps-sheet { background: #ffffff; color: #111827; font-family: Helvetica, Arial, sans-serif; font-size: 14px; line-height: 1.45; padding: 36px 40px; }
.ps-sheet * { box-sizing: border-box; }
.ps-sheet p { margin: 0; }
.ps-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 20px; padding-bottom: 18px; border-bottom: 2px solid var(--ps-brand, #3b7a2f); }
.ps-brand { display: flex; align-items: center; gap: 14px; min-width: 0; }
.ps-logo { width: 80px; height: 60px; object-fit: contain; flex-shrink: 0; }
.ps-company { font-size: 20px; font-weight: 700; color: var(--ps-brand, #3b7a2f); line-height: 1.2; }
.ps-company-line { font-size: 12px; color: #4b5563; }
.ps-title { text-align: right; font-size: 13px; color: #4b5563; flex-shrink: 0; }
.ps-title h2 { margin: 0 0 4px; font-size: 26px; line-height: 1.1; letter-spacing: 0.14em; text-transform: uppercase; color: #111827; }
.ps-section { margin: 22px 0 8px; font-size: 11px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: #6b7280; }
.ps-employee { display: grid; grid-template-columns: 1fr 1.15fr; column-gap: 28px; border: 1px solid #e5e7eb; border-radius: 8px; padding: 8px 16px; }
.ps-field { display: flex; gap: 10px; font-size: 13px; padding: 4px 0; }
.ps-field-label { width: 122px; flex-shrink: 0; color: #6b7280; }
.ps-field-value { min-width: 0; font-weight: 600; color: #111827; overflow-wrap: anywhere; }
.ps-status { color: #b45309; }
.ps-status.ps-paid { color: #15803d; }
.ps-table { width: 100%; border-collapse: separate; border-spacing: 0; margin-top: 18px; border: 1px solid #e5e7eb; border-radius: 8px; overflow: hidden; }
.ps-table th { padding: 8px 14px; font-size: 11px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: #4b5563; text-align: left; background: #f8fafc; }
.ps-table td { padding: 9px 14px; vertical-align: top; border-top: 1px solid #e5e7eb; }
.ps-table .ps-amount { text-align: right; width: 28%; font-variant-numeric: tabular-nums; white-space: nowrap; }
.ps-earning { font-weight: 600; }
.ps-subtotal td { font-weight: 700; background: #f8fafc; }
.ps-net { width: 100%; border-collapse: separate; border-spacing: 0; margin-top: 18px; border: 2px solid var(--ps-brand, #3b7a2f); border-radius: 8px; background: color-mix(in srgb, var(--ps-brand, #3b7a2f) 8%, white); font-size: 15px; font-weight: 700; }
.ps-net td { padding: 14px 16px; vertical-align: middle; }
.ps-net .ps-net-amount { text-align: right; font-size: 22px; color: var(--ps-brand, #2f6b24); font-variant-numeric: tabular-nums; white-space: nowrap; }
.ps-note { margin-top: 28px; padding-top: 10px; text-align: center; font-size: 11px; color: #9ca3af; border-top: 1px solid var(--ps-brand, #e5efe0); }
.ps-modern .ps-head { border-bottom-width: 4px; padding-bottom: 20px; }
.ps-minimal .ps-head { border-bottom-width: 1px; }
.ps-sheet.ps-minimal { padding-top: 28px; }
@media screen and (max-width: 640px) {
  .ps-sheet { padding: 22px 16px; }
  .ps-head { flex-direction: column; gap: 14px; }
  .ps-title { text-align: left; }
  .ps-employee { grid-template-columns: 1fr; }
  .ps-field-label { width: 112px; }
}
@media print {
  .ps-sheet, .ps-sheet.ps-minimal { padding: 0; font-size: 13px; line-height: 1.35; }
  .ps-head { padding-bottom: 12px; }
  .ps-section { margin: 12px 0 6px; }
  .ps-employee { padding: 6px 14px; column-gap: 24px; }
  .ps-field { padding: 2px 0; }
  .ps-table { margin-top: 12px; }
  .ps-table th { padding-top: 4px; padding-bottom: 4px; }
  .ps-table td { padding-top: 5px; padding-bottom: 5px; }
  .ps-net { margin-top: 12px; }
  .ps-net td { padding: 9px 14px; }
  .ps-net .ps-net-amount { font-size: 18px; }
  .ps-note { margin-top: 12px; padding-top: 8px; }
  .ps-head, .ps-employee, .ps-net, .ps-sheet tr { break-inside: avoid; }
  .ps-table th, .ps-subtotal td, .ps-net { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
}
`;

// Printing the app itself (Ctrl+P) while the preview is open prints just the payslip, from the top.
export const PAYSLIP_PREVIEW_PRINT_CSS = `
@media print {
  @page { size: A4; margin: 12mm; }
  html:has(.ps-preview), body:has(> .ps-preview) { height: auto !important; overflow: visible !important; background: #ffffff !important; }
  body:has(> .ps-preview) > :not(.ps-preview) { display: none !important; }
  .ps-preview > div, .ps-preview [role="dialog"], .ps-preview [role="dialog"] > div { position: static !important; display: block !important; width: auto !important; max-width: none !important; max-height: none !important; overflow: visible !important; margin: 0 !important; padding: 0 !important; background: #ffffff !important; box-shadow: none !important; border: 0 !important; transform: none !important; animation: none !important; }
  .ps-preview .modal-backdrop, .ps-preview header, .ps-preview footer { display: none !important; }
}
`;
