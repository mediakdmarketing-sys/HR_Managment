import { Document, Image, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import { employeeFields, formatMoney, payslipColumns } from "./payslipData";

// PDF version of PayslipSheet (same layout and colours), used for downloading and sharing. Rows are
// never split if content ever runs over.
const LINE = "#e5e7eb";
const styles = StyleSheet.create({
  page: { padding: 40, fontFamily: "Helvetica", fontSize: 10, color: "#111827", lineHeight: 1.4 },
  head: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", paddingBottom: 14, borderBottomWidth: 2 },
  brand: { flexDirection: "row", alignItems: "center", flex: 1, paddingRight: 16 },
  logo: { width: 68, height: 52, objectFit: "contain", marginRight: 12 },
  headText: { flex: 1 },
  // Each size sets its own line height: the page's would cramp the large company name.
  company: { fontFamily: "Helvetica-Bold", fontSize: 15, lineHeight: 1.3, marginBottom: 2 },
  companyLine: { fontSize: 8.5, lineHeight: 1.4, color: "#4b5563" },
  title: { alignItems: "flex-end", width: 148 },
  titleText: { fontFamily: "Helvetica-Bold", fontSize: 20, lineHeight: 1.2, letterSpacing: 2, marginBottom: 4 },
  meta: { fontSize: 9, color: "#4b5563", textAlign: "right" },
  section: { fontFamily: "Helvetica-Bold", fontSize: 8.5, letterSpacing: 0.8, color: "#6b7280", marginTop: 16, marginBottom: 6 },
  employee: { flexDirection: "row", flexWrap: "wrap", borderWidth: 1, borderColor: LINE, borderRadius: 6, paddingHorizontal: 10, paddingVertical: 4 },
  field: { width: "50%", flexDirection: "row", paddingVertical: 3, paddingRight: 10 },
  fieldLabel: { width: 96, color: "#6b7280", fontSize: 9 },
  fieldValue: { flex: 1, fontFamily: "Helvetica-Bold", fontSize: 9 },
  table: { marginTop: 14, borderWidth: 1, borderColor: LINE, borderRadius: 6 },
  row: { flexDirection: "row", paddingVertical: 5, paddingHorizontal: 10, borderTopWidth: 1, borderTopColor: LINE },
  headRow: { flexDirection: "row", paddingVertical: 6, paddingHorizontal: 10, backgroundColor: "#f8fafc" },
  th: { fontFamily: "Helvetica-Bold", fontSize: 8, color: "#4b5563", letterSpacing: 0.8 },
  label: { flex: 1 },
  amount: { width: "28%", textAlign: "right" },
  subtotal: { fontFamily: "Helvetica-Bold", backgroundColor: "#f8fafc" },
  net: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 14, paddingVertical: 10, paddingHorizontal: 12, borderRadius: 6, borderWidth: 1.5 },
  netLabel: { fontFamily: "Helvetica-Bold", fontSize: 12 },
  netAmount: { fontFamily: "Helvetica-Bold", fontSize: 15 },
  note: { marginTop: 18, textAlign: "center", fontSize: 8.5, color: "#9ca3af" },
});

const PayslipDocument = ({ payslip, letterhead }) => {
  const { company, logo } = letterhead;
  const appearance = letterhead.appearance || {};
  const brand = appearance.themeColor || "#3b7a2f";
  const contact = [company.phone && `Phone: ${company.phone}`, company.email && `Email: ${company.email}`].filter(Boolean).join(" | ");
  const money = (amount) => formatMoney(amount, payslip.legacyCurrency);
  const columns = payslipColumns(payslip);
  const table = (title, rows, totalLabel, total, amountTitle = "AMOUNT") => (
    <View style={styles.table}>
      <View style={styles.headRow} wrap={false}>
        <Text style={[styles.th, styles.label]}>{title}</Text>
        <Text style={[styles.th, styles.amount]}>{amountTitle}</Text>
      </View>
      {rows.map((row) => (
        <View key={row.label} style={styles.row} wrap={false}>
          <Text style={styles.label}>{row.label}</Text>
          <Text style={styles.amount}>{money(row.amount)}</Text>
        </View>
      ))}
      {totalLabel ? (
        <View style={[styles.row, styles.subtotal]} wrap={false}>
          <Text style={styles.label}>{totalLabel}</Text>
          <Text style={styles.amount}>{money(total)}</Text>
        </View>
      ) : null}
    </View>
  );
  return (
    <Document title={`Payslip ${payslip.payslipNumber} - ${payslip.name}`}>
      <Page size="A4" style={[styles.page, appearance.preset === "minimal" ? { padding: 32 } : appearance.preset === "modern" ? { padding: 34 } : {}]}>
        <View style={[styles.head, { borderBottomColor: brand, borderBottomWidth: appearance.headerStyle === "plain" ? 0 : appearance.headerStyle === "accent" ? 4 : 2 }]}>
          <View style={styles.brand}>
            {logo && <Image style={styles.logo} src={`data:${logo.mime};base64,${logo.data}`} />}
            <View style={styles.headText}>
              <Text style={[styles.company, { color: brand }]} hyphenationCallback={(word) => [word]}>{company.name}</Text>
              {company.address && <Text style={styles.companyLine}>{company.address}</Text>}
              {contact && <Text style={styles.companyLine}>{contact}</Text>}
            </View>
          </View>
          <View style={styles.title}>
            <Text style={styles.titleText}>PAYSLIP</Text>
            <Text style={styles.meta}>Pay period: {payslip.payPeriod}</Text>
            <Text style={styles.meta}>Payslip no: {payslip.payslipNumber}</Text>
          </View>
        </View>

        <Text style={styles.section}>EMPLOYEE DETAILS</Text>
        <View style={styles.employee}>
          {employeeFields(payslip).map(([label, value]) => (
            <View style={styles.field} key={label} wrap={false}>
              <Text style={styles.fieldLabel}>{label}</Text>
              <Text style={[styles.fieldValue, label === "Payment status" ? { color: value === "Paid" ? "#15803d" : "#b45309" } : {}]}>{value || "—"}</Text>
            </View>
          ))}
        </View>

        {payslip.salaryInfo ? table("SALARY INFORMATION (INCREMENT ALREADY INCLUDED, NOT ADDED AGAIN)", payslip.salaryInfo, "", 0, "MONTHLY") : null}
        {table("EARNINGS", columns.earnings, columns.deductions.length ? "Total earnings" : "", columns.totalEarnings)}
        {columns.deductions.length > 0 ? table("DEDUCTIONS", columns.deductions, "Total deductions", columns.totalDeductions) : null}

        <View style={[styles.net, { borderColor: brand }]} wrap={false}>
          <Text style={styles.netLabel}>{payslip.totalLabel} ({payslip.legacyCurrency})</Text>
          <Text style={[styles.netAmount, { color: brand }]}>{money(payslip.total)}</Text>
        </View>

        <Text style={[styles.note, { borderTopWidth: appearance.footerStyle === "plain" ? 0 : 1, borderTopColor: brand, paddingTop: appearance.footerStyle === "plain" ? 0 : 6 }]}>
          This is a computer-generated payslip and does not require a signature.
        </Text>
      </Page>
    </Document>
  );
};

export default PayslipDocument;
