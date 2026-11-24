// The payslip preview: the whole sheet from the top, with Download, Print, Share and Close. It is a
// dialog over the payroll list, so closing returns to the same search, filters and page.
// Sharing hands the PDF itself to the device's share menu. No link to a payslip is created here;
// a link sent from the list's WhatsApp button can be switched off here.
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Download, Link2Off, Printer, Share2 } from "lucide-react";
import { revokePayslipShare } from "../api/payrollApi";
import { confirmAction } from "../utils/confirm";
import Button from "../components/ui/Button";
import Modal from "../components/ui/Modal";
import { toast } from "../utils/toast";
import PayslipSheet from "./PayslipSheet";
import { PAYSLIP_CSS, PAYSLIP_PREVIEW_PRINT_CSS } from "./payslipStyles";
import { printPayslip } from "./printPayslip";

const createFile = async (payslip, letterhead, period) => {
  const { renderPayslipPdf } = await import("./renderPayslipPdf");
  const blob = await renderPayslipPdf(payslip, letterhead);
  return new File([blob], `Payslip-${payslip.payslipNumber}-${period}.pdf`, { type: "application/pdf" });
};

const saveFile = (file) => {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
};

export default function PayslipPreview({ payslip, letterhead, period, onClose }) {
  // The PDF is made as the preview opens: a browser only opens its share menu straight after a click.
  const [prepared, setPrepared] = useState(null);
  const current = prepared?.payslip === payslip && prepared?.letterhead === letterhead ? prepared : null;

  useEffect(() => {
    let active = true;
    createFile(payslip, letterhead, period)
      .catch((error) => {
        console.error("The payslip PDF could not be created:", error);
        return null;
      })
      .then((file) => { if (active) setPrepared({ payslip, letterhead, file }); });
    return () => { active = false; };
  }, [payslip, letterhead, period]);

  const withFile = async (deliver) => {
    let file = current?.file;
    if (!file) {
      try {
        file = await createFile(payslip, letterhead, period);
        setPrepared({ payslip, letterhead, file });
      } catch (error) {
        console.error("The payslip PDF could not be created:", error);
        toast.error("We couldn't create the payslip PDF. Please try again.");
        return;
      }
    }
    await deliver(file);
  };

  const download = () => withFile((file) => {
    saveFile(file);
    toast.success("Payslip downloaded successfully.");
  });

  const share = () => withFile(async (file) => {
    if (!navigator.canShare?.({ files: [file] })) {
      saveFile(file);
      toast.info("This browser can't share files, so the payslip was downloaded. Attach it to your message yourself.");
      return;
    }
    try {
      await navigator.share({ files: [file], title: `Payslip ${payslip.payPeriod}` });
    } catch (error) {
      if (error?.name === "AbortError") return; // the share menu was closed
      saveFile(file);
      toast.warn("Sharing didn't work, so the payslip was downloaded instead.");
    }
  });

  const revokeLink = async () => {
    if (!(await confirmAction("The link sent to this employee for this month stops working.", { title: "Turn off the payslip link?", confirmLabel: "Turn off link", tone: "danger" }))) return;
    try {
      const { revoked } = (await revokePayslipShare(payslip.id, period)).data.data;
      if (revoked) toast.success("The payslip link is turned off.");
      else toast.info("There is no active link for this payslip.");
    } catch (error) {
      toast.error(error.response?.data?.message || "The link could not be turned off. Please try again.");
    }
  };

  const print = () => {
    if (!printPayslip(payslip, letterhead)) toast.error("Allow pop-ups for this site to print the payslip.");
  };

  return createPortal(
    <div className="ps-preview">
      <Modal
        size="lg"
        title="Payslip preview"
        description={`${payslip.name} · ${payslip.payPeriod}. Nothing is sent to anyone unless you share it.`}
        onClose={onClose}
        footer={
          <>
            <Button variant="secondary" data-autofocus data-testid="payslip-close" onClick={onClose}>Close</Button>
            <Button variant="secondary" icon={Link2Off} onClick={revokeLink}>Turn off link</Button>
            <Button variant="secondary" icon={Download} onClick={download}>Download PDF</Button>
            <Button variant="secondary" icon={Share2} onClick={share} loading={!current}>Share</Button>
            <Button icon={Printer} onClick={print}>Print payslip</Button>
          </>
        }
      >
        <style>{PAYSLIP_CSS + PAYSLIP_PREVIEW_PRINT_CSS}</style>
        <PayslipSheet payslip={payslip} letterhead={letterhead} />
      </Modal>
    </div>,
    document.body,
  );
}
