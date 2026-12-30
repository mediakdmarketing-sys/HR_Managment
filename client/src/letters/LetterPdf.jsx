import { createContext, useContext } from "react";
import { Document, Font, Image, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import {
  fillPronouns,
  formatAmount,
  formatLetterDate,
  lines,
  outline,
  pronouns,
  salarySentence,
} from "./letterDefaults";
import { REFEREE_FIELDS, boldPieces, contractLines, contractParts } from "./contractStandard";

// Layout mirrors the company's offer letter: A4, letterhead repeated on every page,
// numbered section headings and a signature/date line at the foot of each page.
// Never split words across lines with hyphens.
Font.registerHyphenationCallback((word) => [word]);

const COLORS = {
  ink: "#111827",
  muted: "#374151",
};

// Density levels: renderLetterPdf steps up a level when a letter would run past its page
// limit, so long addresses or clauses tighten the spacing instead of adding a page.
const DENSITY = [
  { fontSize: 10, lineHeight: 1.4, paragraph: 6, headingTop: 6, headingBottom: 4, block: 8, subject: 10, header: 14, logo: 64 },
  { fontSize: 9.6, lineHeight: 1.34, paragraph: 5, headingTop: 5, headingBottom: 3, block: 6, subject: 8, header: 10, logo: 58 },
  { fontSize: 9.2, lineHeight: 1.28, paragraph: 4, headingTop: 4, headingBottom: 2, block: 5, subject: 6, header: 8, logo: 52 },
];
export const MAX_DENSITY = DENSITY.length - 1;

const buildStyles = (level, appearance = {}) => {
  const d = DENSITY[level];
  const brand = appearance.themeColor || "#3b7a2f";
  const preset = appearance.preset || "classic";
  return StyleSheet.create({
    page: {
      paddingTop: preset === "minimal" ? 24 : preset === "modern" ? 36 : 30,
      paddingBottom: 54,
      paddingHorizontal: preset === "minimal" ? 52 : preset === "modern" ? 40 : 44,
      fontFamily: "Helvetica",
      fontSize: d.fontSize,
      lineHeight: d.lineHeight,
      color: COLORS.ink,
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      marginBottom: preset === "modern" ? d.header + 4 : d.header,
      paddingBottom: appearance.headerStyle === "plain" ? 0 : 7,
      borderBottomWidth: appearance.headerStyle === "plain" ? 0 : appearance.headerStyle === "accent" ? 3 : 1,
      borderBottomColor: brand,
    },
    logo: { width: Math.round(d.logo * 1.28), height: d.logo, objectFit: "contain", marginRight: 14 },
    companyName: { fontFamily: "Helvetica-Bold", fontSize: preset === "modern" ? 19 : 17, color: COLORS.ink, lineHeight: 1.2 },
    companyLine: { fontFamily: "Helvetica-Bold", fontSize: 10.5, color: brand, lineHeight: 1.3 },
    bold: { fontFamily: "Helvetica-Bold" },
    block: { marginBottom: d.block },
    line: { fontFamily: "Helvetica-Bold" },
    subject: { fontFamily: "Helvetica-Bold", fontSize: d.fontSize + 2, marginTop: 2, marginBottom: d.subject },
    heading: {
      fontFamily: "Helvetica-Bold",
      fontSize: d.fontSize + 2,
      marginTop: d.headingTop,
      marginBottom: d.headingBottom,
    },
    paragraph: { marginBottom: d.paragraph, textAlign: "justify" },
    list: { marginBottom: d.paragraph },
    field: { flexDirection: "row", marginBottom: 1.5, paddingLeft: 4 },
    fieldLabel: { fontFamily: "Helvetica-Bold" },
    fieldValue: { flex: 1 },
    bulletRow: { flexDirection: "row", marginBottom: 1.5, paddingLeft: 14 },
    bullet: { width: 14 },
    bulletText: { flex: 1, textAlign: "justify" },
    signature: { height: 36, width: 120, objectFit: "contain", marginTop: 2 },
    signatureSpace: { height: 26 },
    signatureLine: {
      width: 170,
      borderBottomWidth: 1,
      borderBottomColor: COLORS.muted,
      borderBottomStyle: "dotted",
      marginTop: 4,
      marginBottom: 3,
    },
    acknowledgment: { marginTop: d.block + 4 },
    footer: {
      position: "absolute",
      bottom: 24,
      left: 44,
      right: 44,
      flexDirection: "row",
      justifyContent: "space-between",
      fontFamily: "Helvetica-Bold",
      fontSize: 10,
      paddingTop: appearance.footerStyle === "rule" ? 6 : 0,
      borderTopWidth: appearance.footerStyle === "rule" ? 1 : 0,
      borderTopColor: brand,
    },
    footerBlank: { width: 160, borderBottomWidth: 1, borderBottomColor: COLORS.ink, marginLeft: 4 },
    footerItem: { flexDirection: "row", alignItems: "flex-end" },
    pageCounter: { position: "absolute", top: 0, left: 0, fontSize: 1, color: "#ffffff" },
  });
};

const StylesContext = createContext(buildStyles(0));
const useStyles = () => useContext(StylesContext);

const imageSource = (image) => (image ? `data:${image.mime};base64,${image.data}` : null);

// Invisible fixed element whose render callback reports the final page count.
const PageCounter = ({ onPageCount }) => {
  const styles = useStyles();
  if (!onPageCount) return null;
  return (
    <Text
      fixed
      style={styles.pageCounter}
      render={({ totalPages }) => {
        onPageCount(totalPages);
        return " ";
      }}
    />
  );
};

// As on the company's own letters: the last part of the address shares a line with the phone and email.
const addressLines = (company) => {
  const contact = [company.phone && `Phone:${company.phone}`, company.email && `Email:${company.email}`].filter(Boolean).join(" | ");
  const address = String(company.address || "");
  const cut = address.lastIndexOf(",");
  if (cut < 0 || !company.phone) return [address, contact].filter(Boolean);
  return [address.slice(0, cut + 1), `${address.slice(cut + 1).trim()}/${contact}`];
};

const Letterhead = ({ company, logo }) => {
  const styles = useStyles();
  return (
    <View style={styles.header} fixed>
      {logo && <Image src={imageSource(logo)} style={styles.logo} />}
      <View style={{ flex: 1 }}>
        <Text style={styles.companyName}>{company.name}</Text>
        {addressLines(company).map((line) => <Text key={line} style={styles.companyLine}>{line}</Text>)}
      </View>
    </View>
  );
};

const SignatureFooter = () => {
  const styles = useStyles();
  return (
    <View style={styles.footer} fixed>
      <View style={styles.footerItem}>
        <Text>Signature:</Text>
        <View style={styles.footerBlank} />
      </View>
      <View style={styles.footerItem}>
        <Text>Date:</Text>
        <View style={styles.footerBlank} />
      </View>
    </View>
  );
};

const Heading = ({ children }) => {
  const styles = useStyles();
  // minPresenceAhead keeps a heading from being left alone at the bottom of a page.
  return (
    <Text style={styles.heading} minPresenceAhead={34}>
      {children}
    </Text>
  );
};

const Paragraphs = ({ text }) => {
  const styles = useStyles();
  return lines(text).map((paragraph, index) => (
    <Text key={index} style={styles.paragraph}>
      {paragraph}
    </Text>
  ));
};

const Bullets = ({ text }) => {
  const styles = useStyles();
  return (
    <View style={styles.list}>
      {lines(text).map((item, index) => (
        <View key={index} style={styles.bulletRow} wrap={false}>
          <Text style={styles.bullet}>•</Text>
          <Text style={styles.bulletText}>{item}</Text>
        </View>
      ))}
    </View>
  );
};

// A numbered list whose entries may have their own bullet points.
const NumberedOutline = ({ text }) => {
  const styles = useStyles();
  return (
    <View style={styles.list}>
      {outline(text).map((entry, index) => (
        <View key={index}>
          <View style={styles.bulletRow} wrap={false}>
            <Text style={styles.bullet}>{index + 1}.</Text>
            <Text style={styles.bulletText}>{entry.text}</Text>
          </View>
          {entry.items.map((item, position) => (
            <View key={position} style={[styles.bulletRow, { paddingLeft: 28 }]} wrap={false}>
              <Text style={styles.bullet}>•</Text>
              <Text style={styles.bulletText}>{item}</Text>
            </View>
          ))}
        </View>
      ))}
    </View>
  );
};

const Fields = ({ rows, labelWidth = 92 }) => {
  const styles = useStyles();
  return (
    <View style={styles.list}>
      {rows
        .filter(([, value]) => value)
        .map(([label, value]) => (
          <View key={label} style={styles.field}>
            <Text style={[styles.fieldLabel, { width: labelWidth }]}>{label}:</Text>
            <Text style={styles.fieldValue}>{value}</Text>
          </View>
        ))}
    </View>
  );
};

const Recipient = ({ letter }) => {
  const styles = useStyles();
  return (
    <View style={styles.block}>
      <Text style={styles.line}>To:</Text>
      <Text style={[styles.line, { paddingLeft: 4 }]}>{`${letter.title} ${letter.fullName},`.trim()}</Text>
      {lines(letter.address).map((addressLine, index) => (
        <Text key={index} style={[styles.line, { paddingLeft: 4 }]}>
          {addressLine}
        </Text>
      ))}
    </View>
  );
};

const SignOff = ({ letter, company, signature, stamp }) => {
  const styles = useStyles();
  return (
    <View wrap={false} style={{ marginTop: 4 }}>
      <Text style={styles.bold}>Sincerely,</Text>
      <Text style={styles.bold}>For {company.legalName || company.name}</Text>
      <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 24 }}>
        {signature ? (
          <Image src={imageSource(signature)} style={styles.signature} />
        ) : (
          <View style={styles.signatureSpace} />
        )}
        {stamp && <Image src={imageSource(stamp)} style={{ height: 52, width: 96, objectFit: "contain" }} />}
      </View>
      <View style={styles.signatureLine} />
      <Text style={{ color: COLORS.muted }}>Authorized Person</Text>
      {letter.signatoryName ? <Text style={styles.bold}>{letter.signatoryName}</Text> : null}
      <Text style={styles.bold}>{letter.signatoryTitle}</Text>
    </View>
  );
};

const OfferLetterBody = ({ letter, company, logo, signature, stamp, onPageCount }) => {
  const styles = useStyles();
  const name = `${letter.title} ${letter.fullName}`.trim();
  const companyName = company.legalName || company.name;
  return (
    <Page size="A4" style={styles.page}>
      <Letterhead company={company} logo={logo} />
      <SignatureFooter />
      <PageCounter onPageCount={onPageCount} />

      <View style={styles.block}>
        <Text style={styles.line}>Date: {formatLetterDate(letter.date)}</Text>
      </View>
      <Recipient letter={letter} />
      {letter.nationalId ? (
        <Text style={[styles.line, styles.block]}>National ID Card No.: {letter.nationalId}</Text>
      ) : null}
      <Text style={styles.subject}>Subject: Offer of Employment – {letter.designation}</Text>

      <Text style={[styles.bold, styles.block]}>Dear {name},</Text>
      <Text style={styles.paragraph}>
        After a detailed review of your application and successful completion of the interview process, we are
        pleased to extend an offer of employment for the position of {letter.designation} with {companyName}.
      </Text>
      <Text style={styles.paragraph}>
        Your employment with the Company will be governed by the terms summarized below:
      </Text>

      <Heading>1. Position &amp; Start Date</Heading>
      <Fields
        rows={[
          ["Position", letter.designation],
          ["Department", letter.department],
          ["Start Date", formatLetterDate(letter.joiningDate)],
          ["Reporting To", letter.reportingTo],
        ]}
      />

      <Heading>2. Compensation</Heading>
      <Text style={styles.paragraph}>
        <Text style={styles.bold}>Monthly Salary: </Text>
        {salarySentence(letter)}
      </Text>
      {letter.confidentiality ? (
        <Text style={styles.paragraph}>
          <Text style={styles.bold}>Salary Confidentiality: </Text>
          {letter.confidentiality}
        </Text>
      ) : null}
      {letter.paymentDay ? (
        <Text style={styles.paragraph}>
          All payments will be made via bank transfer on the {letter.paymentDay} of each month.
        </Text>
      ) : null}

      <Heading>3. Working Hours</Heading>
      <Fields
        rows={[
          ["Work Schedule", letter.workDays],
          ["Working Hours", letter.workHours],
          ["Breaks", letter.breaks],
        ]}
      />

      <Heading>4. Job Responsibilities</Heading>
      <Text style={styles.paragraph}>
        As a {letter.designation}, your primary duties will include, but are not limited to:
      </Text>
      <Bullets text={letter.responsibilities} />
      <Paragraphs text={letter.responsibilitiesNote} />

      <Heading>5. Probation &amp; Performance Review</Heading>
      <Text style={styles.paragraph}>
        Your initial period of employment will be {letter.probationPeriod}, during which your performance,
        conduct, and adherence to company standards will be reviewed. Successful completion of this
        probationary period will confirm your continued employment and eligibility for company benefits.
      </Text>

      <Heading>6. Leave Policy</Heading>
      <Paragraphs text={letter.leavePolicy} />

      <Heading>7. Early Termination Clause</Heading>
      <Text style={styles.paragraph}>
        If the Employee wishes to resign, they must provide {letter.noticePeriod} written notice to the Company.
        If the Employee discontinues employment without prior notice or stops reporting to work without serving
        the required notice period, the Company reserves the right to withhold salary or settle any outstanding
        dues in accordance with Company policy.
      </Text>

      <Heading>8. Employment Terms</Heading>
      <Paragraphs text={letter.employmentTerms} />

      <Heading>9. Location &amp; Work Requirements</Heading>
      <Paragraphs text={letter.workArrangement} />
      <Bullets text={letter.workRequirements} />
      <Paragraphs text={letter.workRequirementsNote} />

      {lines(letter.documentsRequired).length > 0 && (
        <>
          <Heading>9.1 Documents Required for Submission</Heading>
          <Paragraphs text={letter.documentsIntro} />
          <NumberedOutline text={letter.documentsRequired} />
          {lines(letter.documentInstructions).length > 0 && (
            // Kept together, so the title is never separated from its instructions.
            <View wrap={false}>
              <Text style={[styles.bold, { marginBottom: 2 }]}>Important Instructions:</Text>
              <Bullets text={letter.documentInstructions} />
            </View>
          )}
        </>
      )}

      {/* The closing section and the signature stay together on one page. */}
      <View wrap={false}>
        <Heading>10. Acceptance of Offer</Heading>
        <Text style={styles.paragraph}>
          Please confirm your acceptance of this offer by signing and returning a copy of this letter as soon as
          possible.
        </Text>
        <Text style={styles.paragraph}>
          We look forward to welcoming you to our team and are confident that your skills and enthusiasm will
          contribute significantly to the continued growth and success of {companyName}.
        </Text>

        <SignOff letter={letter} company={company} signature={signature} stamp={stamp} />
      </View>

      {/* Signed on the signature and date line at the foot of the page. */}
      <View wrap={false} style={styles.acknowledgment}>
        <Text style={styles.heading}>Acknowledgment by Employee</Text>
        <Text style={styles.paragraph}>
          I, {letter.fullName}, accept the above offer of employment and agree to the terms and conditions as outlined.
        </Text>
      </View>
    </Page>
  );
};

const ServiceLetterBody = ({ letter, company, logo, signature, stamp, onPageCount }) => {
  const styles = useStyles();
  const name = `${letter.title} ${letter.fullName}`.trim();
  const words = pronouns(letter.title);
  const companyName = company.legalName || company.name;
  const period = letter.currentlyEmployed
    ? `since ${formatLetterDate(letter.joiningDate)} and is currently employed with us`
    : `from ${formatLetterDate(letter.joiningDate)} to ${formatLetterDate(letter.lastWorkingDate)}`;
  return (
    <Page size="A4" style={styles.page}>
      <Letterhead company={company} logo={logo} />
      <PageCounter onPageCount={onPageCount} />

      <View style={[styles.block, { flexDirection: "row", justifyContent: "space-between" }]}>
        <Text style={styles.line}>Ref No.: {letter.referenceNo}</Text>
        <Text style={styles.line}>Date: {formatLetterDate(letter.date)}</Text>
      </View>

      <Text style={[styles.subject, { textAlign: "center", marginTop: 10 }]}>TO WHOM IT MAY CONCERN</Text>
      <Text style={styles.subject}>Subject: Service Letter – {name}</Text>

      <Text style={styles.paragraph}>
        This is to certify that {name}
        {letter.nationalId ? ` (National ID Card No.: ${letter.nationalId})` : ""} has served {companyName} as a{" "}
        {letter.designation} {period}.
      </Text>

      <Heading>1. Employment Details</Heading>
      <Fields
        rows={[
          ["Employee Name", name],
          ["Employee ID", letter.employeeId],
          ["Designation", letter.designation],
          ["Department", letter.department],
          ["Date Joined", formatLetterDate(letter.joiningDate)],
          [
            letter.currentlyEmployed ? "Status" : "Last Working Day",
            letter.currentlyEmployed ? "Currently employed" : formatLetterDate(letter.lastWorkingDate),
          ],
          ["Employment Type", letter.employmentType],
          ["Work Arrangement", letter.workArrangement],
        ]}
        labelWidth={118}
      />

      <Heading>2. Duties &amp; Responsibilities</Heading>
      <Text style={styles.paragraph}>
        During {words.possessive} tenure, {words.possessive} key responsibilities included:
      </Text>
      <Bullets text={letter.responsibilities} />

      <Heading>3. Conduct &amp; Performance</Heading>
      <Paragraphs text={fillPronouns(letter.conduct, letter)} />

      <Text style={[styles.paragraph, { marginTop: 6 }]}>
        This letter is issued upon the request of {name} for {letter.purpose}. We wish {words.object}{" "}
        {letter.currentlyEmployed ? "continued success" : "every success in all future endeavours"}.
      </Text>

      <SignOff letter={letter} company={company} signature={signature} stamp={stamp} />
    </Page>
  );
};

// The contract form: the saved details, in sections that appear only when HR filled them in.
const ContractBody = ({ letter, company, logo, signature, stamp, onPageCount }) => {
  const styles = useStyles();
  const name = `${letter.title} ${letter.fullName}`.trim();
  const amount = letter.salaryAmount ? [letter.currency, formatAmount(letter.salaryAmount)].filter(Boolean).join(" ") : "";
  const sections = [
    ["Employee Details", [
      ["Full Name", name], ["National ID No.", letter.nationalId], ["Address", lines(letter.address).join(", ")],
      ["Email", letter.email], ["Phone", letter.phone],
    ]],
    ["Position & Contract Period", [
      ["Position", letter.designation], ["Department", letter.department], ["Contract Type", letter.contractType],
      ["Start Date", formatLetterDate(letter.startDate)], ["End Date", formatLetterDate(letter.endDate)], ["Reporting To", letter.reportingTo],
    ]],
    ["Compensation", [
      ["Monthly Salary", amount && `${amount}${letter.salaryWords ? ` (${letter.salaryWords})` : ""}`], ["Payment Day", letter.paymentDay],
    ]],
    ["Working Hours", [["Work Schedule", letter.workDays], ["Working Hours", letter.workHours]]],
  ].filter(([, rows]) => rows.some(([, value]) => value));
  const terms = lines(letter.terms);
  return (
    <Page size="A4" style={styles.page}>
      <Letterhead company={company} logo={logo} />
      <SignatureFooter />
      <PageCounter onPageCount={onPageCount} />
      <View style={[styles.block, { flexDirection: "row", justifyContent: "space-between" }]}>
        <Text style={styles.line}>{letter.referenceNo ? `Ref No.: ${letter.referenceNo}` : ""}</Text>
        <Text style={styles.line}>Date: {formatLetterDate(letter.date)}</Text>
      </View>
      <Text style={styles.subject}>Subject: Contract Form – {letter.designation || name}</Text>
      {sections.map(([title, rows], index) => (
        <View key={title}>
          <Heading>{index + 1}. {title}</Heading>
          <Fields rows={rows} labelWidth={118} />
        </View>
      ))}
      {terms.length > 0 && (
        <>
          <Heading>{sections.length + 1}. Terms</Heading>
          <Paragraphs text={letter.terms} />
        </>
      )}
      <SignOff letter={letter} company={company} signature={signature} stamp={stamp} />
      <View wrap={false} style={styles.acknowledgment}>
        <Text style={styles.heading}>Employee Signature</Text>
        <View style={styles.signatureSpace} />
        <View style={styles.signatureLine} />
        <Text style={styles.bold}>{name}</Text>
      </View>
    </Page>
  );
};

// The company's full agreement, laid out as its original: letterhead on every page, then the referees,
// the employee's signature with the notary's acknowledgment, and the company's signature.
const Rich = ({ text }) => {
  const styles = useStyles();
  return boldPieces(text).map((piece, index) => <Text key={index} style={piece.bold ? styles.bold : undefined}>{piece.text}</Text>);
};

const ContractLine = ({ line }) => {
  const styles = useStyles();
  if (line.kind === "h1") return <Heading><Text style={{ fontSize: 13 }}>{line.text}</Text></Heading>;
  if (line.kind === "h2") return <Heading>{line.text}</Heading>;
  if (line.kind === "h3") return <Text style={[styles.heading, { textDecoration: "underline" }]} minPresenceAhead={34}>{line.text}</Text>;
  if (line.kind === "p") return <Text style={styles.paragraph}><Rich text={line.text} /></Text>;
  return (
    <View wrap={false} style={[styles.bulletRow, line.kind === "sub" ? { paddingLeft: 30 } : null]}>
      <Text style={styles.bullet}>{line.kind === "bullet" ? "•" : line.kind === "sub" ? "o" : line.marker}</Text>
      <Text style={styles.bulletText}><Rich text={line.text} /></Text>
    </View>
  );
};

const Blank = ({ label, value }) => {
  const styles = useStyles();
  return <Text style={{ marginTop: 10 }}>{label}: <Text style={styles.bold}>{value || "____________________________"}</Text></Text>;
};

const StandardContractBody = ({ letter, company, logo, signature, stamp, onPageCount }) => {
  const styles = useStyles();
  const name = `${letter.title} ${letter.fullName}`.trim();
  const companyName = company.legalName || company.name;
  const values = {
    position: letter.designation,
    company: companyName,
    startDate: formatLetterDate(letter.startDate),
    agreementDate: formatLetterDate(letter.agreementDate),
    fullName: name,
    nationalId: letter.nationalId,
    address: lines(letter.address).join(", "),
    duties: lines(letter.duties).map((duty) => `- ${duty}`).join("\n"),
    probation: letter.probationPeriod && `The initial period of employment will be ${letter.probationPeriod}, during which performance, conduct, and adherence to company standards will be reviewed. Successful completion of this probationary period will confirm continued employment and eligibility for company benefits.`,
    workHours: letter.workHours,
    workDays: letter.workDays,
    salary: salarySentence({ ...letter, salaryNote: "payable as per company payroll policies." }),
    paymentDay: letter.paymentDay,
    noticePeriod: letter.noticePeriod,
    leavePolicy: letter.leavePolicy,
  };
  const added = lines(letter.terms);
  const year = String(letter.agreementDate || letter.date || "").slice(0, 4);
  return (
    <Page size="A4" style={styles.page}>
      <View fixed>
        <Letterhead company={company} logo={logo} />
      </View>
      <PageCounter onPageCount={onPageCount} />
      <Text style={[styles.subject, { fontSize: 18 }]}>Contract of Employment</Text>
      {contractParts(letter).map((part) => (
        <View key={part.id}>
          {contractLines(part, values).map((line, index) => <ContractLine key={index} line={line} />)}
          {/* What HR recorded about this appointment, printed only when filled in. */}
          {part.id === "opening" && (
            <Fields labelWidth={90} rows={[["Department", letter.department], ["Reporting To", letter.reportingTo], ["Contract Type", letter.contractType], ["Start Date", formatLetterDate(letter.startDate)], ["End Date", formatLetterDate(letter.endDate)]]} />
          )}
        </View>
      ))}
      {added.length > 0 && (
        <>
          <Heading>Additional Terms</Heading>
          <Paragraphs text={letter.terms} />
        </>
      )}
      <Heading>References</Heading>
      <Text style={styles.paragraph}>The Employee has provided the names and contact details of two professional referees who are not related to the Employee and may be contacted for employment verification or background checks. National identity information is included based on their nationality.</Text>
      {[1, 2].map((number) => (
        <View key={number} wrap={false} style={styles.block}>
          <Text style={styles.bold}>Referee {number}:</Text>
          {REFEREE_FIELDS.map(([key, label]) => <Text key={key}>{label}: {letter[`referee${number}${key}`]}</Text>)}
        </View>
      ))}
      <Text style={styles.paragraph}><Text style={styles.bold}>IN WITNESS WHEREOF,</Text> the parties have executed this Agreement as of the date set forth below. By signing below, both the Company and the Employee acknowledge that they have read, understood, and agreed to all the terms and conditions outlined in this Agreement.</Text>
      <Text style={styles.paragraph}>The Employee’s signature shall be notarized by a licensed notary public at a recognized banking institution.</Text>
      <View wrap={false}>
        <Text style={styles.heading}>Signed by the Employee:</Text>
        <Blank label="Name" value={name} />
        <Blank label="Signature" />
        <Blank label="Date" />
      </View>
      <View wrap={false}>
        <Text style={styles.heading}>Notary Acknowledgment:</Text>
        <Blank label="State of" />
        <Blank label="County of" />
        <Text style={[styles.paragraph, { marginTop: 10 }]}>On this ______ day of ____________, {year}, before me, the undersigned Notary Public, personally appeared ____________________________, known to me (or satisfactorily proven) to be the person whose name is subscribed to this instrument, and acknowledged that {pronouns(letter.title).subject} executed the same for the purposes therein contained. In witness whereof, I hereunto set my hand and official seal.</Text>
        <Blank label="Notary Public Signature" />
        <Blank label="My Commission Expires" />
        <Text>(Seal)</Text>
      </View>
      <View wrap={false}>
        <Text style={styles.heading}>Signed on behalf of the Company:</Text>
        <Blank label="Name" value={letter.signatoryName} />
        <Blank label="Title" value={letter.signatoryTitle} />
        {(signature || stamp) && (
          <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 24, marginTop: 8 }}>
            {signature && <Image src={imageSource(signature)} style={styles.signature} />}
            {stamp && <Image src={imageSource(stamp)} style={{ height: 52, width: 96, objectFit: "contain" }} />}
          </View>
        )}
        <Blank label="Signature" />
        <Blank label="Date" />
      </View>
    </Page>
  );
};

export const ContractDocument = ({ density = 0, ...props }) => {
  const styles = buildStyles(density, props.appearance);
  // A contract saved before the full agreement keeps the form it was saved in.
  const Body = props.letter.format === "standard" ? StandardContractBody : ContractBody;
  return (
    <Document title={`${props.letter.fullName} - Contract Form`} author={props.company.legalName || props.company.name}>
      <StylesContext.Provider value={styles}>
        <Body {...props} />
      </StylesContext.Provider>
    </Document>
  );
};

export const OfferLetterDocument = ({ density = 0, ...props }) => {
  const styles = buildStyles(density, props.appearance);
  return (
    <Document title={`${props.letter.fullName} - Offer Letter`} author={props.company.legalName || props.company.name}>
      <StylesContext.Provider value={styles}>
        <OfferLetterBody {...props} />
      </StylesContext.Provider>
    </Document>
  );
};

export const ServiceLetterDocument = ({ density = 0, ...props }) => {
  const styles = buildStyles(density, props.appearance);
  return (
    <Document title={`${props.letter.fullName} - Service Letter`} author={props.company.legalName || props.company.name}>
      <StylesContext.Provider value={styles}>
        <ServiceLetterBody {...props} />
      </StylesContext.Provider>
    </Document>
  );
};
