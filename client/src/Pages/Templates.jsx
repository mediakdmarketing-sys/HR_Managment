import { useEffect, useMemo, useRef, useState } from "react";
import { NoResultsArt } from "../components/ui/Art";
import PageHeader from "../components/ui/PageHeader";
import {
  Building2,
  FileBadge,
  FileSignature,
  ImagePlus,
  Loader2,
  Palette,
  PenLine,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import { toast } from "../utils/toast";
import UserLayout from "../layouts/UserLayout";
import BackButton from "../components/ui/BackButton";
import LetterEditor from "../components/LetterEditor";
import LetterImageLibrary from "../components/LetterImageLibrary";
import ContractList from "../components/ContractList";
import { useNavigate, useSearchParams } from "react-router-dom";
import { getRecruitmentRows } from "../api/recruitmentApi";
import Pagination from "../components/ui/Pagination";
import { usePagination } from "../utils/usePagination";
import { useSessionState } from "../utils/useSessionState";
import { getUser } from "../utils/auth";
import { getEmployeeOptions, getUsers } from "../api/userApi";
import { DEFAULT_COMPANY } from "../letters/companyDefaults";
import {
  getContracts,
  getLetterSettings,
  removeTemplateSignature,
  saveCompanyDetails,
  saveDocumentAppearance,
  saveTemplateLogo,
  saveTemplateSignature,
} from "../api/templateApi";
import { formatDate as formatStamp } from "../utils/userTime.js";
import LoadError from "../components/ui/LoadError";
import { Loading } from "../components/ui/Loader";

const MAX_IMAGE_BYTES = 500 * 1024;

const inputClassName =
  "mt-1 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-normal text-slate-700 outline-none transition focus:border-teal-500 focus:ring-2 focus:ring-teal-100";

// Used when the letter settings cannot be loaded, so letters can still be created.
const DEFAULT_APPEARANCE = {
  themeColor: "#3b7a2f",
  preset: "classic",
  headerStyle: "rule",
  footerStyle: "rule",
};
const DEFAULT_SETTINGS = {
  logo: null,
  signature: null,
  company: DEFAULT_COMPANY,
  appearance: DEFAULT_APPEARANCE,
};

const companyFields = [
  ["name", "Letterhead name", "KD Associates INC (Buffalo)"],
  ["legalName", "Legal name (used in the letter text)", "KD Associates Buffalo INC"],
  ["address", "Address", "9950 County Rd, Clarence Center, NY 14032, USA"],
  ["phone", "Phone", "+1 716 400 9006"],
  ["email", "Email", "hr@company.com"],
  ["signatoryTitle", "Default signatory title", "HR Manager / Director"],
];

const formatDate = (value) =>
  value
    ? formatStamp(value, { month: "short", day: "numeric", year: "numeric" }, "en")
    : "—";

const readImage = (file) =>
  new Promise((resolve, reject) => {
    if (!["image/png", "image/jpeg"].includes(file.type)) {
      reject(new Error("Image must be a PNG or JPEG"));
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      reject(new Error("Image must be 500 KB or smaller"));
      return;
    }
    const reader = new FileReader();
    reader.onload = () =>
      resolve({ fileName: file.name, mime: file.type, data: String(reader.result).split(",")[1] || "" });
    reader.onerror = () => reject(new Error("Unable to read the image"));
    reader.readAsDataURL(file);
  });

const ImageCard = ({ title, description, image, isBusy, onUpload, onRemove, icon: Icon }) => {
  const inputRef = useRef(null);
  return (
    <div className="flex flex-col rounded-2xl border border-slate-200 p-4">
      <div className="flex items-center gap-2">
        <Icon className="text-teal-600" size={18} />
        <h3 className="font-semibold text-slate-800">{title}</h3>
      </div>
      <p className="mt-1 text-xs text-slate-500">{description}</p>
      <div className="mt-4 grid h-24 place-content-center rounded-xl border border-dashed border-slate-300 bg-[#ffffff] p-2">
        {image ? (
          <img src={`data:${image.mime};base64,${image.data}`} alt={title} className="max-h-20 max-w-44 object-contain" />
        ) : (
          <span className="text-xs text-slate-500 dark:text-slate-400">No image</span>
        )}
      </div>
      <input
        ref={inputRef}
        type="file"
        accept="image/png,image/jpeg"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) onUpload(file);
        }}
      />
      <div className="mt-3 flex gap-2">
        <button
          type="button"
          disabled={isBusy}
          onClick={() => inputRef.current?.click()}
          className={`inline-flex flex-1 items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-sm font-semibold transition disabled:opacity-60 ${
            image ? "border border-slate-200 text-slate-700 hover:bg-slate-50" : "bg-teal-700 text-white hover:bg-teal-800"
          }`}
        >
          {isBusy ? <Loader2 className="animate-spin" size={16} /> : image ? <RefreshCw size={16} /> : <ImagePlus size={16} />}
          {image ? "Replace" : "Add"}
        </button>
        {image && onRemove && (
          <button
            type="button"
            disabled={isBusy}
            onClick={onRemove}
            className="rounded-xl border border-slate-200 px-3 text-slate-500 transition hover:bg-red-50 hover:text-red-700"
            aria-label={`Remove ${title.toLowerCase()}`}
          >
            <Trash2 size={16} />
          </button>
        )}
      </div>
    </div>
  );
};

function Templates() {
  const user = getUser();
  const isHr = user?.role === "HR";
  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  const [company, setCompany] = useState(DEFAULT_SETTINGS.company);
  const [isSettingsLoading, setIsSettingsLoading] = useState(true);
  const [settingsError, setSettingsError] = useState("");
  const [settingsFailed, setSettingsFailed] = useState(false);
  const [settingsAttempt, setSettingsAttempt] = useState(0);
  const [busyImage, setBusyImage] = useState("");
  const [libraryRevision, setLibraryRevision] = useState(0);
  // Another default chosen in the image library: the letterhead above shows it too.
  const reloadImages = () => getLetterSettings().then((response) => {
    const { logo, signature, stamp } = response.data.data;
    setSettings((current) => ({ ...current, logo, signature, stamp }));
  }).catch(() => {});
  const [isSavingCompany, setIsSavingCompany] = useState(false);
  const [isSavingAppearance, setIsSavingAppearance] = useState(false);
  const [employees, setEmployees] = useState([]);
  const [options, setOptions] = useState({ departments: [], roles: [] });
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [employeesAttempt, setEmployeesAttempt] = useState(0);
  const [contractsAttempt, setContractsAttempt] = useState(0);
  const [search, setSearch] = useSessionState("letters.search", "");
  const [department, setDepartment] = useSessionState("letters.department", "All departments");
  const [role, setRole] = useSessionState("letters.role", "All roles");
  const [status, setStatus] = useSessionState("letters.status", "All statuses");
  const [editor, setEditor] = useState(null);
  const [contracts, setContracts] = useState({ loading: true, rows: [], error: "" });
  // The candidate page links here with ?candidate=<id> to fill in that person's contract form.
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const candidateId = params.get("candidate") || "";

  useEffect(() => {
    if (!isHr) return;
    let active = true;
    getContracts()
      .then((response) => {
        const rows = response.data?.data;
        if (active) setContracts({ loading: false, rows: Array.isArray(rows) ? rows : [], error: "" });
      })
      .catch((error) => { if (active) setContracts({ loading: false, rows: [], error: error.response?.data?.message || "Saved contract forms could not be loaded." }); });
    return () => { active = false; };
  }, [isHr, contractsAttempt]);

  useEffect(() => {
    if (!isHr || !candidateId || contracts.loading) return;
    let active = true;
    Promise.all(["recruitmentCandidates", "recruitmentApplications", "recruitmentJobs"].map((table) => getRecruitmentRows(table)))
      .then(([candidates, applications, jobs]) => {
        if (!active) return;
        const candidate = (candidates.data.data || []).find((item) => item.id === candidateId);
        if (!candidate) {
          toast.error("That candidate was not found.", { theme: "dark" });
          return;
        }
        const application = (applications.data.data || []).find((item) => item.candidateId === candidateId);
        const job = (jobs.data.data || []).find((item) => item.id === application?.jobId);
        setEditor({
          type: "contract", partyType: "candidate", fromCandidate: true,
          record: contracts.rows.find((item) => item.partyType === "candidate" && item.partyId === candidateId) || null,
          employee: { id: candidate.id, name: candidate.name || "", email: candidate.email || "", phone: candidate.phone || "", address: candidate.location || "", jobTitle: job?.title || "", department: job?.department || "" },
        });
      })
      .catch(() => { if (active) toast.error("The candidate could not be loaded.", { theme: "dark" }); });
    return () => { active = false; };
    // Opens once per candidate link, after the saved forms are known.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isHr, candidateId, contracts.loading]);

  // The original contract opens first; a renewal opens only when there is no original.
  const openContract = (employee) => {
    const own = contracts.rows.filter((item) => item.partyType === "employee" && item.partyId === employee.id);
    setEditor({ type: "contract", partyType: "employee", employee, record: own.find((item) => !item.isRenewal) || own[0] || null });
  };
  // A saved form carries its own details; the person is only needed for a new one.
  const editContract = (item) => setEditor({ type: "contract", partyType: item.partyType, record: item, employee: { id: item.partyId, name: item.contract.fullName } });
  const anotherContract = (item) => setEditor({
    type: "contract", partyType: item.partyType, record: null,
    // Another contract for an employee who already has one is a renewal unless HR says otherwise.
    startAsRenewal: item.partyType === "employee",
    employee: employees.find((employee) => item.partyType === "employee" && employee.id === item.partyId) ||
      { id: item.partyId, name: item.contract.fullName, email: item.contract.email, phone: item.contract.phone, address: item.contract.address, jobTitle: item.contract.designation, department: item.contract.department },
  });
  const keepContract = (saved) => setContracts((current) => ({ ...current, rows: [saved, ...current.rows.filter((item) => item.id !== saved.id)] }));
  const closeEditor = () => {
    setEditor(null);
    if (editor?.fromCandidate) {
      if (Number(window.history.state?.idx) > 0) navigate(-1);
      else setParams({}, { replace: true });
    }
  };

  // The employee table and the letterhead settings load independently, so one failing
  // request does not block the other.
  useEffect(() => {
    if (!isHr) return;
    let active = true;
    Promise.all([getUsers(1, "all", 1000), getEmployeeOptions()])
      .then(([usersResponse, optionsResponse]) => {
        if (!active) return;
        setEmployees(Array.isArray(usersResponse.data?.data?.users) ? usersResponse.data.data.users : []);
        setOptions(optionsResponse.data.data);
      })
      .catch((error) => {
        if (active) setLoadError(error.response?.data?.message || "Unable to load employees.");
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isHr, employeesAttempt]);

  useEffect(() => {
    if (!isHr) return;
    let active = true;
    getLetterSettings()
      .then((response) => {
        if (!active) return;
        const loaded = response.data.data;
        const merged = { ...DEFAULT_SETTINGS, ...loaded, company: { ...DEFAULT_SETTINGS.company, ...loaded.company } };
        setSettings(merged);
        setCompany(merged.company);
      })
      .catch((error) => {
        if (active) {
          // A server without letter settings is not a failed load: the default details are used.
          setSettingsFailed(error.response?.status !== 404);
          setSettingsError(
            error.response?.status === 404
              ? "The server does not support letter settings yet. Deploy the latest backend; letters use the default company details until then."
              : error.response?.data?.message || "Unable to load the letterhead settings.",
          );
        }
      })
      .finally(() => {
        if (active) setIsSettingsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isHr, settingsAttempt]);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return employees.filter(
      (employee) =>
        (!term ||
          employee.name?.toLowerCase().includes(term) ||
          employee.email?.toLowerCase().includes(term) ||
          employee.id?.toLowerCase().includes(term)) &&
        (department === "All departments" || employee.department === department) &&
        (role === "All roles" || employee.role === role) &&
        (status === "All statuses" || employee.status === status),
    );
  }, [employees, search, department, role, status]);
  const pagination = usePagination(filtered, { resetKey: JSON.stringify([search, department, role, status]), storageKey: "letters" });
  const pageRows = pagination.pageItems;

  const uploadImage = async (kind, file) => {
    setBusyImage(kind);
    try {
      const image = await readImage(file);
      const save = kind === "logo" ? saveTemplateLogo : saveTemplateSignature;
      const response = await save(image);
      const hadImage = Boolean(settings[kind]);
      setSettings((current) => ({ ...current, [kind]: response.data.data }));
      toast.success(`${kind === "logo" ? "Logo" : "Signature"} ${hadImage ? "replaced" : "added"}`, { theme: "dark" });
      setLibraryRevision((value) => value + 1);
    } catch (error) {
      toast.error(error.response?.data?.message || error.message, { theme: "dark" });
    } finally {
      setBusyImage("");
    }
  };

  const removeSignature = async () => {
    setBusyImage("signature");
    try {
      await removeTemplateSignature();
      setSettings((current) => ({ ...current, signature: null }));
      setLibraryRevision((value) => value + 1);
      toast.success("Signature removed", { theme: "dark" });
    } catch (error) {
      toast.error(error.response?.data?.message || "Unable to remove the signature.", { theme: "dark" });
    } finally {
      setBusyImage("");
    }
  };

  const saveCompany = async (event) => {
    event.preventDefault();
    if (isSavingCompany) return;
    setIsSavingCompany(true);
    try {
      const response = await saveCompanyDetails(company);
      setSettings((current) => ({ ...current, company: response.data.data }));
      setCompany(response.data.data);
      toast.success("Company details saved", { theme: "dark" });
    } catch (error) {
      toast.error(error.response?.data?.message || "Unable to save company details.", { theme: "dark" });
    } finally {
      setIsSavingCompany(false);
    }
  };

  const saveAppearance = async (event) => {
    event.preventDefault();
    if (isSavingAppearance) return;
    setIsSavingAppearance(true);
    try {
      const response = await saveDocumentAppearance(settings.appearance);
      setSettings((current) => ({ ...current, appearance: response.data.data }));
      toast.success("Document appearance saved", { theme: "dark" });
    } catch (error) {
      toast.error(error.response?.data?.message || "Unable to save document appearance.", { theme: "dark" });
    } finally {
      setIsSavingAppearance(false);
    }
  };

  const updateEmployee = (updated) =>
    setEmployees((current) => current.map((employee) => (employee.id === updated.id ? updated : employee)));

  if (!isHr) {
    return (
      <UserLayout>
        <div className="flex flex-col items-center rounded-2xl bg-white p-10 text-center shadow-sm ring-1 ring-slate-200/70">
          <ShieldAlert className="text-red-500" size={36} />
          <h1 className="mt-4 text-2xl font-bold text-slate-800">Access denied</h1>
          <p className="mt-2 text-sm text-slate-500">Letter templates are available to HR only.</p>
        </div>
      </UserLayout>
    );
  }

  const companyChanged =
    !settingsError && companyFields.some(([key]) => (company[key] || "") !== (settings.company[key] || ""));

  return (
    <UserLayout>
      <div className="space-y-6">
        <BackButton />
        <PageHeader title="Letter Templates" description="Create offer letters, service letters and contract forms, and download them as PDF." />

        {loadError && <LoadError message={loadError} onRetry={() => { setIsLoading(true); setLoadError(""); setEmployeesAttempt((count) => count + 1); }} />}

        <section className="rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200/70">
          <div className="mb-5 flex items-start gap-3">
            <div className="grid h-10 w-10 shrink-0 place-content-center rounded-xl bg-teal-50 text-teal-700">
              <Building2 size={19} />
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-800">Letterhead</h2>
              <p className="text-sm text-slate-500">Shown at the top of every letter and in the signature block.</p>
            </div>
          </div>

          {settingsFailed && <LoadError message={settingsError} onRetry={() => { setIsSettingsLoading(true); setSettingsError(""); setSettingsFailed(false); setSettingsAttempt((count) => count + 1); }} />}
          {settingsError && !settingsFailed && (
            <p className="mb-4 rounded-xl bg-amber-50 p-3 text-sm text-amber-700">{settingsError}</p>
          )}
          {isSettingsLoading ? (
            <Loading variant="centre" label="Loading letterhead..." />
          ) : settingsFailed ? null : (
            <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,2fr)]">
              <ImageCard
                title="Company logo"
                description="PNG or JPEG, up to 500 KB."
                icon={ImagePlus}
                image={settings.logo}
                isBusy={busyImage === "logo"}
                onUpload={(file) => uploadImage("logo", file)}
              />
              <ImageCard
                title="Authorised signature"
                description="Optional. Placed above “Authorized Person”."
                icon={PenLine}
                image={settings.signature}
                isBusy={busyImage === "signature"}
                onUpload={(file) => uploadImage("signature", file)}
                onRemove={removeSignature}
              />
              <form onSubmit={saveCompany} className="rounded-2xl border border-slate-200 p-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  {companyFields.map(([key, label, placeholder]) => (
                    <label
                      key={key}
                      className={`block text-sm font-semibold text-slate-700 ${key === "address" ? "sm:col-span-2" : ""}`}
                    >
                      {label}
                      <input
                        required={key === "name"}
                        value={company?.[key] || ""}
                        placeholder={placeholder}
                        onChange={(event) => setCompany((current) => ({ ...current, [key]: event.target.value }))}
                        className={inputClassName}
                      />
                    </label>
                  ))}
                </div>
                <div className="mt-4 flex justify-end">
                  <button
                    type="submit"
                    disabled={!companyChanged || isSavingCompany}
                    className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
                  >
                    {isSavingCompany && <Loader2 className="animate-spin" size={16} />}
                    Save company details
                  </button>
                </div>
              </form>
            </div>
          )}
          {!isSettingsLoading && <div className="mt-5"><LetterImageLibrary revision={libraryRevision} onDefaultChanged={reloadImages} /></div>}
          {!isSettingsLoading && !settingsFailed && (
            <form onSubmit={saveAppearance} className="mt-5 grid gap-5 rounded-2xl border border-slate-200 p-4 lg:grid-cols-2">
              <div>
                <div className="flex items-center gap-2">
                  <Palette className="text-teal-600" size={18} />
                  <h3 className="font-semibold text-slate-800">Document appearance</h3>
                </div>
                <p className="mt-1 text-xs text-slate-500">Shared appearance for new offer letters and payslips. Existing finalized documents are unchanged.</p>
                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  <label className="text-sm font-semibold text-slate-700">
                    Theme color
                    <input
                      type="color"
                      value={settings.appearance.themeColor}
                      onChange={(event) => setSettings((current) => ({
                        ...current,
                        appearance: { ...current.appearance, themeColor: event.target.value },
                      }))}
                      className="mt-1 h-11 w-full rounded-lg border border-slate-200 bg-white p-1"
                    />
                  </label>
                  <label className="text-sm font-semibold text-slate-700">
                    Layout preset
                    <select
                      value={settings.appearance.preset}
                      onChange={(event) => setSettings((current) => ({
                        ...current,
                        appearance: { ...current.appearance, preset: event.target.value },
                      }))}
                      className={inputClassName}
                    >
                      <option value="classic">Classic</option>
                      <option value="modern">Modern</option>
                      <option value="minimal">Minimal</option>
                    </select>
                  </label>
                  <label className="text-sm font-semibold text-slate-700">
                    Header styling
                    <select
                      value={settings.appearance.headerStyle}
                      onChange={(event) => setSettings((current) => ({
                        ...current,
                        appearance: { ...current.appearance, headerStyle: event.target.value },
                      }))}
                      className={inputClassName}
                    >
                      <option value="rule">Brand rule</option>
                      <option value="accent">Bold accent</option>
                      <option value="plain">Plain</option>
                    </select>
                  </label>
                  <label className="text-sm font-semibold text-slate-700">
                    Footer styling
                    <select
                      value={settings.appearance.footerStyle}
                      onChange={(event) => setSettings((current) => ({
                        ...current,
                        appearance: { ...current.appearance, footerStyle: event.target.value },
                      }))}
                      className={inputClassName}
                    >
                      <option value="rule">Brand rule</option>
                      <option value="plain">Plain</option>
                    </select>
                  </label>
                </div>
                <div className="mt-4 flex justify-end">
                  <button
                    type="submit"
                    disabled={isSavingAppearance}
                    className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
                  >
                    {isSavingAppearance && <Loader2 className="animate-spin" size={16} />}
                    Save appearance
                  </button>
                </div>
              </div>
              <div
                className="rounded-xl border bg-white p-5 shadow-sm"
                style={{ borderColor: `${settings.appearance.themeColor}66` }}
                aria-label="Live document appearance preview"
              >
                <div
                  className="flex items-center gap-3 pb-3"
                  style={{
                    borderBottom: settings.appearance.headerStyle === "plain"
                      ? "none"
                      : `${settings.appearance.headerStyle === "accent" ? 4 : settings.appearance.preset === "modern" ? 3 : 1}px solid ${settings.appearance.themeColor}`,
                  }}
                >
                  {settings.logo && <img src={`data:${settings.logo.mime};base64,${settings.logo.data}`} alt="" className="h-10 w-14 object-contain" />}
                  <div>
                    <p className="font-bold" style={{ color: settings.appearance.themeColor }}>{company.name || "Company name"}</p>
                    <p className="text-xs text-slate-500">{company.address || "Company address"}</p>
                  </div>
                </div>
                <p className="mt-5 text-xs font-bold uppercase tracking-widest" style={{ color: settings.appearance.themeColor }}>Offer Letter / Payslip</p>
                <div className="mt-3 h-2 w-3/4 rounded bg-slate-100" />
                <div className="mt-2 h-2 w-full rounded bg-slate-100" />
                <div className="mt-2 h-2 w-5/6 rounded bg-slate-100" />
                <div
                  className="mt-8 border-t pt-2 text-right text-xs text-slate-400"
                  style={{ borderColor: settings.appearance.footerStyle === "plain" ? "transparent" : settings.appearance.themeColor }}
                >
                  {settings.appearance.preset} · live preview
                </div>
              </div>
            </form>
          )}
        </section>

        <section className="overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-slate-200/70">
          <div className="border-b border-slate-100 p-5">
            <h2 className="text-lg font-bold text-slate-800">Employees</h2>
            <p className="text-sm text-slate-500">Choose an employee to prepare their offer or service letter.</p>
            <div className="mt-4 flex flex-col gap-3 lg:flex-row lg:flex-wrap">
              <div className="relative min-w-56 flex-1">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
                <input
                  type="search"
                  value={search}
                  onChange={(event) => {
                    setSearch(event.target.value);
                  }}
                  placeholder="Search by name, email or employee ID"
                  className={`${inputClassName} mt-0 pl-10`}
                />
              </div>
              <select
                value={department}
                onChange={(event) => {
                  setDepartment(event.target.value);
                }}
                className={`${inputClassName} mt-0 lg:w-52`}
              >
                <option>All departments</option>
                {options.departments.map((option) => (
                  <option key={option}>{option}</option>
                ))}
              </select>
              <select
                value={role}
                onChange={(event) => {
                  setRole(event.target.value);
                }}
                className={`${inputClassName} mt-0 lg:w-44`}
              >
                <option>All roles</option>
                {options.roles.map((option) => (
                  <option key={option}>{option}</option>
                ))}
              </select>
              <select
                value={status}
                onChange={(event) => {
                  setStatus(event.target.value);
                }}
                className={`${inputClassName} mt-0 lg:w-44`}
              >
                <option>All statuses</option>
                {(options.statuses || ["Active", "Not Active"]).map((option) => (
                  <option key={option}>{option}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-left">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-5 py-3.5">Employee</th>
                  <th className="px-5 py-3.5">Employee ID</th>
                  <th className="px-5 py-3.5">Department</th>
                  <th className="px-5 py-3.5">Role</th>
                  <th className="px-5 py-3.5">Joined</th>
                  <th className="px-5 py-3.5 text-right">Letters</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {isLoading ? (
                  <tr>
                    <td colSpan={6} className="px-5 py-10 text-center"><div className="table-state">
                      <Loading variant="rows" label="Loading employees..." /></div>
                    </td>
                  </tr>
                ) : pageRows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-5 py-10 text-center text-sm text-slate-500"><div className="table-state">
                      {!loadError && <NoResultsArt />}
                      {loadError ? "Employees could not be loaded." : "No employees match your search."}</div>
                    </td>
                  </tr>
                ) : (
                  pageRows.map((employee) => (
                    <tr key={employee.id} className="hover:bg-slate-50">
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-3">
                          <div className="grid h-9 w-9 shrink-0 place-content-center rounded-full bg-teal-50 text-sm font-bold text-teal-700">
                            {employee.name?.charAt(0)?.toUpperCase()}
                          </div>
                          <div className="min-w-0">
                            <p className="truncate font-semibold text-slate-800">{employee.name}</p>
                            <p className="truncate text-xs text-slate-500">{employee.email}</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-5 py-3.5 text-sm text-slate-600">{employee.id}</td>
                      <td className="px-5 py-3.5 text-sm text-slate-600">{employee.department || "—"}</td>
                      <td className="px-5 py-3.5 text-sm text-slate-600">{employee.designation || employee.role}</td>
                      <td className="px-5 py-3.5 text-sm text-slate-600">
                        {formatDate(employee.joiningDate || employee.createdAt)}
                      </td>
                      <td className="px-5 py-3.5">
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditor({ type: "offer", employee })}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
                          >
                            <FileSignature size={15} />
                            Offer letter
                          </button>
                          <button
                            type="button"
                            onClick={() => openContract(employee)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:border-teal-200 hover:bg-teal-50 hover:text-teal-700"
                          >
                            <FileSignature size={15} />
                            Contract
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditor({ type: "service", employee })}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:border-teal-200 hover:bg-teal-50 hover:text-teal-700 disabled:opacity-50"
                          >
                            <FileBadge size={15} />
                            Service letter
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <Pagination pagination={pagination} noun="employees" always className="border-t border-slate-100 !px-5" />
        </section>

        <ContractList contracts={contracts.rows} loading={contracts.loading} error={contracts.error} onRetry={() => { setContracts({ loading: true, rows: [], error: "" }); setContractsAttempt((count) => count + 1); }} onEdit={editContract} onNew={anotherContract} />
      </div>

      {editor && (
        <LetterEditor
          key={`${editor.type}-${editor.employee.id}-${editor.record?.id || "new"}`}
          type={editor.type}
          employee={editor.employee}
          record={editor.record || null}
          startAsRenewal={Boolean(editor.startAsRenewal)}
          partyType={editor.partyType}
          settings={settings}
          onClose={closeEditor}
          onProfileSaved={updateEmployee}
          onSaved={keepContract}
        />
      )}
    </UserLayout>
  );
}

export default Templates;
