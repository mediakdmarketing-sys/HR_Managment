import { employeeFields, formatMoney, payslipColumns } from "./payslipData";

const contactOf = (company) => [company.phone && `Phone: ${company.phone}`, company.email && `Email: ${company.email}`].filter(Boolean).join(" | ");

// The payslip document: letterhead, employee details, earnings, any deductions and the net pay.
const PayslipSheet = ({ payslip, letterhead }) => {
  const { company, logo } = letterhead;
  const appearance = letterhead.appearance || {};
  const color = appearance.themeColor || "#3b7a2f";
  const preset = appearance.preset || "classic";
  const headerStyle = appearance.headerStyle || "rule";
  const footerStyle = appearance.footerStyle || "rule";
  const money = (amount) => formatMoney(amount, payslip.legacyCurrency);
  const columns = payslipColumns(payslip);
  const table = (title, rows, totalLabel, total, amountTitle = "Amount") => (
    <table className="ps-table" aria-label={title}>
      <thead>
        <tr>
          <th>{title}</th>
          <th className="ps-amount">{amountTitle}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.label}>
            <td className="ps-earning">{row.label}</td>
            <td className="ps-amount">{money(row.amount)}</td>
          </tr>
        ))}
        {totalLabel && (
          <tr className="ps-subtotal">
            <td>{totalLabel}</td>
            <td className="ps-amount">{money(total)}</td>
          </tr>
        )}
      </tbody>
    </table>
  );
  return (
    <div className={`ps-sheet ps-${preset}`} style={{ "--ps-brand": color }}>
      <div
        className="ps-head"
        style={{
          borderColor: color,
          borderBottomWidth: headerStyle === "plain" ? 0 : headerStyle === "accent" ? 4 : undefined,
        }}
      >
        <div className="ps-brand">
          {logo && <img className="ps-logo" src={`data:${logo.mime};base64,${logo.data}`} alt={company.name} />}
          <div>
            <p className="ps-company">{company.name}</p>
            {company.address && <p className="ps-company-line">{company.address}</p>}
            <p className="ps-company-line">{contactOf(company)}</p>
          </div>
        </div>
        <div className="ps-title">
          <h2>Payslip</h2>
          <p className="ps-period">
            Pay period: <strong>{payslip.payPeriod}</strong>
          </p>
          <p>Payslip no: {payslip.payslipNumber}</p>
        </div>
      </div>

      <h3 className="ps-section">Employee details</h3>
      <div className="ps-employee">
        {employeeFields(payslip).map(([label, value]) => (
          <div className="ps-field" key={label}>
            <span className="ps-field-label">{label}</span>
            <span className={`ps-field-value${label === "Payment status" ? ` ps-status ${value === "Paid" ? "ps-paid" : ""}` : ""}`}>{value || "—"}</span>
          </div>
        ))}
      </div>

      {payslip.salaryInfo && table("Salary information (increment already included, not added again)", payslip.salaryInfo, "", 0, "Monthly")}
      {table("Earnings", columns.earnings, columns.deductions.length ? "Total earnings" : "", columns.totalEarnings)}
      {columns.deductions.length > 0 && table("Deductions", columns.deductions, "Total deductions", columns.totalDeductions)}

      <table className="ps-net">
        <tbody>
          <tr>
            <td>{payslip.totalLabel} ({payslip.legacyCurrency})</td>
            <td className="ps-net-amount">{money(payslip.total)}</td>
          </tr>
        </tbody>
      </table>

      <p className="ps-note" style={{ borderTopWidth: footerStyle === "plain" ? 0 : undefined }}>
        This is a computer-generated payslip and does not require a signature.
      </p>
    </div>
  );
};

export default PayslipSheet;
