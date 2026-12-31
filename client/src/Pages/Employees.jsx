import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { NoResultsArt } from "../components/ui/Art";
import PageHeader from "../components/ui/PageHeader";
import { AlertTriangle, Ban, Eye, Pencil, Plus, Search, X, Trash2, Archive, RotateCcw, Download } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { toast } from "../utils/toast";
import UserLayout from "../layouts/UserLayout";
import BackButton from "../components/ui/BackButton";
import {
  updateUser,
  keepAfterWorkbuddyRemoval,
  createUser,
  saveEmployeePhoto,
  disableUser,
  getEmployeeOptions,
  getUsers,
  importEmployeesCsv,
} from "../api/userApi";
import { getUser } from "../utils/auth";
import { OTHER_BANK, bankOptions, isEmployeeBankDetailsComplete } from "../utils/bank";
import CsvImportPanel from "../components/CsvImportPanel";
import ExportControl from "../components/ExportControl";
import EmployeeEditForm from "../components/EmployeeEditForm";
import JoiningDateSourceFields from "../components/JoiningDateSourceFields";
import { emptySource, sourceIsBlank, validateJoiningDateSource } from "../utils/joiningDateSource";
import EmployeeDeletionDialog from "../components/EmployeeDeletionDialog";
import BulkEmployeeDeleteDialog from "../components/BulkEmployeeDeleteDialog";
import EmployeeAvatar from "../components/EmployeeAvatar";
import { EmployeePhotoField } from "../components/EmployeePhotoField";
import { setEmployeePhoto } from "../utils/employeePhotos";
import { photoErrorMessage } from "../utils/profilePhoto";
import Modal from "../components/ui/Modal";
import Pagination from "../components/ui/Pagination";
import { useDiscardGuard } from "../components/ui/useDiscardGuard";
import { usePagination } from "../utils/usePagination";
import { useSessionState } from "../utils/useSessionState";
import { employeeReport } from "../utils/reports";
import { Loading } from "../components/ui/Loader";
import { confirmAction } from "../utils/confirm";
import { canonicalDepartment, departmentList, departmentOptions } from "../utils/departments";
import { userToday } from "../utils/userTime.js";
import LoadError from "../components/ui/LoadError";


const initialForm = {
  employeeId: "",
  name: "",
  email: "",
  role: "Employee",
  department: "",
  status: "Active",
  countryCode: "LK",
  countryOfEmployment: "Sri Lanka",
  address: "",
  city: "",
  country: "Sri Lanka",
  postalCode: "",
  pinCode: "",
  phone: "",
  personalEmail: "",
  dateOfBirth: "",
  nationalId: "",
  bankName: "",
  otherBankName: "",
  accountHolderName: "",
  accountNumber: "",
  bankBranch: "",
  bankCode: "",
  bankBranchCode: "",
  micrCode: "",
  ifscCode: "",
  joiningDate: "",
  lastWorkingDate: "",
  assignedTeamLead: "Not assigned",
  title: "",
  designation: "",
};

const inputClassName =
  "mt-1 w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-700 outline-none transition focus:border-teal-500 focus:ring-2 focus:ring-teal-100";

const employeeImportColumns = [
  ["employeeId", false], ["name", true], ["email", true], ["role", true], ["department", true],
  ["status", true],
  ["dateOfBirth", false], ["countryOfEmployment", false], ["countryCode", false], ["address", false], ["city", false],
  ["country", false], ["postalCode", false], ["pinCode", false],
  ["phone", false], ["personalEmail", false], ["nationalId", false],
  ["bankName", false], ["otherBankName", false], ["accountHolderName", false], ["accountNumber", false, null, true],
  ["bankBranch", false], ["bankCode", false], ["bankBranchCode", false], ["micrCode", false], ["ifscCode", false],
  ["joiningDate", false], ["lastWorkingDate", false], ["assignedTeamLead", false], ["title", false], ["designation", false],
].map(([key, required, requiredNote, sensitive]) => ({
  key,
  header: key,
  required,
  requiredNote,
  sensitive,
}));

const employeeImportRequiredHeaders = [
  ["name"], ["email"], ["role"], ["department"], ["status"],
];

// departments: the accepted list (standard departments plus ones already in use).
const validateEmployeeImportRow = (row, departments = []) => {
  const errors = [];
  
  // REQUIRED FIELDS - Exactly 5 core fields
  const required = [
    ["name", "Name"], 
    ["email", "Email"], 
    ["role", "Role"], 
    ["department", "Department"],
    ["status", "Status"],
  ];
  
  required.forEach(([key, label]) => {
    if (!String(row[key] || "").trim()) errors.push(`${label} is required.`);
  });
  
  // The department must be one on the list; "seo" and "SEO " are accepted as "SEO".
  if (String(row.department || "").trim() && !canonicalDepartment(row.department, departments)) {
    errors.push(`Department must be one of: ${departmentList(departmentOptions(departments))}.`);
  }

  // Validate Employee ID format if provided
  if (row.employeeid && !/^EMP\d{3,}$/i.test(row.employeeid.trim())) {
    errors.push("Employee ID must use EMP followed by at least three digits.");
  }
  
  // Validate Email format
  if (row.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(row.email || "").trim())) {
    errors.push("Email is not valid.");
  }
  
  // Validate Status value (accept all four formats: Active, active, Not Active, inactive)
  if (row.status) {
    const statusLower = String(row.status || "").trim().toLowerCase();
    if (!["active", "not active", "inactive"].includes(statusLower)) {
      errors.push("Status must be 'Active', 'active', 'Not Active', or 'inactive'.");
    }
  }
  
  // OPTIONAL FIELDS - Validate format only if provided
  
  // Birthday
  if (row.dateofbirth) {
    const dateOfBirth = String(row.dateofbirth || "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth)) {
      errors.push("Birthday must use YYYY-MM-DD format.");
    } else {
      const birthDate = new Date(`${dateOfBirth}T00:00:00Z`);
      if (Number.isNaN(birthDate.getTime()) || birthDate > new Date()) {
        errors.push("Birthday must be a valid past date.");
      }
    }
  }
  
  // Phone
  if (row.phone && !/^\+?[0-9\s()-]{7,20}$/.test(String(row.phone || "").trim())) {
    errors.push("Phone number format is not valid.");
  }
  
  // Account Number
  if (row.accountnumber && !/^\d{6,20}$/.test(String(row.accountnumber || "").replace(/[\s-]/g, ""))) {
    errors.push("Account number must contain 6 to 20 digits.");
  }
  
  // Country-specific validation only if country is provided
  const country = String(row.countrycode || row.countryofemployment || "").trim().toLowerCase();
  
  if (country === "lk" || country === "sri lanka") {
    if (row.postalcode && !/^\d{5}$/.test(row.postalcode || "")) {
      errors.push("Sri Lankan postal code must contain five digits.");
    }
  }
  
  if (country === "in" || country === "india") {
    if (row.pincode && !/^\d{6}$/.test(row.pincode || "")) {
      errors.push("Indian PIN code must contain six digits.");
    }
    if (row.ifsccode && !/^[A-Z]{4}0[A-Z0-9]{6}$/i.test(String(row.ifsccode || "").trim())) {
      errors.push("Indian IFSC code must be a valid 11-character code.");
    }
  }
  
  // Joining Date
  if (row.joiningdate) {
    const joiningDate = String(row.joiningdate || "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(joiningDate)) {
      errors.push("Joining date must use YYYY-MM-DD format.");
    }
  }
  
  // Personal Email
  if (row.personalemail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(row.personalemail || "").trim())) {
    errors.push("Personal email is not valid.");
  }
  
  return errors;
};

const FieldError = ({ errors, name }) =>
  errors[name] ? (
    <p id={`${name}-error`} className="mt-1 text-xs font-medium text-red-600">
      {errors[name]}
    </p>
  ) : null;

const validateNewEmployee = (form) => {
  const errors = {};
  const requireText = (field, label) => {
    if (!String(form[field] || "").trim()) errors[field] = `${label} is required.`;
  };
  
  // REQUIRED FIELDS - Core 5 fields
  requireText("name", "Name");
  if (String(form.name || "").trim().length > 0 && String(form.name || "").trim().length < 2) {
    errors.name = "Enter at least 2 characters.";
  }
  
  requireText("email", "Company email");
  if (form.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) {
    errors.email = "Enter a valid email address.";
  }
  
  requireText("role", "Role");
  requireText("department", "Department");
  
  // Status is required - but typically set via dropdown, not text input
  if (!form.status || !["Active", "Not Active"].includes(form.status)) {
    errors.status = "Status is required and must be either 'Active' or 'Not Active'.";
  }
  
  // Employee ID - Optional but must be valid if provided
  if (form.employeeId && !/^EMP\d{3,}$/i.test(form.employeeId.trim())) {
    errors.employeeId = "Employee ID must use EMP followed by at least three digits.";
  }
  
  // OPTIONAL FIELDS - Validate format only if provided
  
  // Birthday (dateOfBirth) is OPTIONAL
  if (form.dateOfBirth) {
    if (!isValidIsoDate(form.dateOfBirth)) {
      errors.dateOfBirth = "Enter a valid birthday (YYYY-MM-DD).";
    } else if (form.dateOfBirth > userToday()) {
      errors.dateOfBirth = "Birthday must be a past date.";
    }
  }
  
  if (form.phone && !/^\+?[0-9\s()-]{7,20}$/.test(form.phone.trim())) {
    errors.phone = "Enter a valid phone number.";
  }
  
  if (form.designation && String(form.designation || "").trim().length > 100) {
    errors.designation = "Designation must be 100 characters or fewer.";
  }
  
  if (form.joiningDate && !isValidIsoDate(form.joiningDate)) {
    errors.joiningDate = "Enter a valid joining date.";
  }
  
  if (form.lastWorkingDate && !isValidIsoDate(form.lastWorkingDate)) {
    errors.lastWorkingDate = "Enter a valid last working date.";
  }
  
  if (form.address && String(form.address || "").trim().length > 250) {
    errors.address = "Address must be 250 characters or fewer.";
  }
  
  if (form.city && String(form.city || "").trim().length > 100) {
    errors.city = "City must be 100 characters or fewer.";
  }
  
  if (form.country && String(form.country || "").trim().length > 100) {
    errors.country = "Country must be 100 characters or fewer.";
  }
  
  // Country-specific validation only if country is selected
  if (form.countryCode === "LK" && form.postalCode && !/^\d{5}$/.test(form.postalCode || "")) {
    errors.postalCode = "Enter a valid five-digit postal code.";
  }
  
  if (form.countryCode === "IN" && form.pinCode && !/^\d{6}$/.test(form.pinCode || "")) {
    errors.pinCode = "Enter a valid six-digit PIN code.";
  }
  
  if (form.bankName && form.bankName === OTHER_BANK && !String(form.otherBankName || "").trim()) {
    errors.otherBankName = "Enter the bank name.";
  }
  
  if (form.accountHolderName && String(form.accountHolderName || "").trim().length > 0 && String(form.accountHolderName || "").trim().length < 2) {
    errors.accountHolderName = "Enter at least 2 characters.";
  }
  
  if (form.accountNumber && !/^\d{6,20}$/.test(String(form.accountNumber || "").replace(/[\s-]/g, ""))) {
    errors.accountNumber = "Account number must contain 6 to 20 digits.";
  }
  
  if (form.countryCode === "IN" && form.ifscCode && !/^[A-Z]{4}0[A-Z0-9]{6}$/i.test(String(form.ifscCode || "").trim())) {
    errors.ifscCode = "Enter a valid 11-character IFSC code.";
  }
  
  if (form.personalEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.personalEmail.trim())) {
    errors.personalEmail = "Enter a valid personal email address.";
  }
  
  return errors;
};

const isValidIsoDate = (value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ""))) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};

// Badge colours by department (lower case). Other departments get the neutral grey badge.
const DEPARTMENT_COLORS = {
  "web development": "bg-blue-100 text-blue-700",
  admin: "bg-amber-100 text-amber-700",
  "social media": "bg-purple-100 text-purple-700",
  "ghl crm": "bg-cyan-100 text-cyan-700",
  "content writer": "bg-pink-100 text-pink-700",
  seo: "bg-emerald-100 text-emerald-700",
  csr: "bg-rose-100 text-rose-700",
  "commission calculator": "bg-orange-100 text-orange-700",
  software: "bg-blue-100 text-blue-700",
  "digital marketing": "bg-purple-100 text-purple-700",
  hr: "bg-amber-100 text-amber-700",
};

function Employees() {
  const user = getUser();
  const navigate = useNavigate();
  const canAddEmployee = user?.role === "HR";
  const [employees, setEmployees] = useState([]);
  const [employeeOptions, setEmployeeOptions] = useState({
    roles: [],
    departments: [],
    managedDepartments: [],
    countries: [],
    banksByCountry: {},
    assignedTeamLeads: [],
  });
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [loadAttempt, setLoadAttempt] = useState(0);
  const retryLoad = () => {
    setIsLoading(true);
    setLoadError("");
    setLoadAttempt((count) => count + 1);
  };
  const [searchTerm, setSearchTerm] = useSessionState("employees.search", "");
  const [departmentFilter, setDepartmentFilter] = useSessionState("employees.department", "All departments");
  const [statusFilter, setStatusFilter] = useSessionState("employees.status", "All statuses");
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [editingEmployee, setEditingEmployee] = useState(null);
  // The employee whose delete / archive / restore dialog is open, and which action it opened with.
  const [managing, setManaging] = useState(null);
  // Bulk delete: the ticked employee ids (kept across pages) and the employees in the open dialog.
  const [selectedIds, setSelectedIds] = useState([]);
  const [bulkDeleting, setBulkDeleting] = useState(null);
  const [form, setForm] = useState(initialForm);
  // The optional photo chosen in the Add form, and one waiting to be uploaded again because the
  // employee was saved but the photo was not.
  const [newPhoto, setNewPhoto] = useState(null);
  const [photoRetry, setPhotoRetry] = useState(null);
  const [retryingPhoto, setRetryingPhoto] = useState(false);
  const [formErrors, setFormErrors] = useState({});
  // Where the joining date comes from (3A.2): one source for a new employee, one common source for an import file.
  const [joiningSource, setJoiningSource] = useState(emptySource());
  const [showJoiningSourceErrors, setShowJoiningSourceErrors] = useState(false);
  const [importSource, setImportSource] = useState(emptySource());
  const [showImportSourceErrors, setShowImportSourceErrors] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [disablingId, setDisablingId] = useState(null);
  // Refs block a second click that lands before React re-renders the disabled button.
  const savingRef = useRef(false);
  const disablingRef = useRef(false);

  useEffect(() => {
    let isMounted = true;

    const loadEmployees = async () => {
      try {
        const [response, optionsResponse] = await Promise.all([
          getUsers(1, "all", 1000),
          getEmployeeOptions(),
        ]);
        if (isMounted) {
          setEmployees(response.data.data.users);
          setEmployeeOptions(optionsResponse.data.data);
        }
      } catch (error) {
        if (isMounted) {
          setLoadError(
            error.response?.data?.message || "Unable to load employees.",
          );
        }
      } finally {
        if (isMounted) {
          setIsLoading(false);
        }
      }
    };

    loadEmployees();
    return () => {
      isMounted = false;
    };
  }, [loadAttempt]);

  // One list for the filter, the Add form and the import check: the standard departments, then any
  // other department an existing employee already has (those stay valid and are never rewritten).
  const departmentChoices = useMemo(
    () => departmentOptions([...employeeOptions.departments, ...employees.map((employee) => employee.department)]),
    [employeeOptions.departments, employees],
  );
  const checkImportRow = useCallback((row) => validateEmployeeImportRow(row, departmentChoices), [departmentChoices]);
  // A new employee starts in the first listed department (the list comes from the server).
  // The import template's dropdown and a new employee's starting department use the managed list only;
  // departments that only old records still carry stay accepted but are not offered for new people.
  const managedChoices = useMemo(
    () => (employeeOptions.managedDepartments?.length ? employeeOptions.managedDepartments : departmentChoices),
    [employeeOptions.managedDepartments, departmentChoices],
  );
  const firstDepartment = managedChoices[0] || "";

  const filteredEmployees = useMemo(() => {
    const search = searchTerm.trim().toLowerCase();

    return employees.filter((employee) => {
      const matchesSearch =
        !search ||
      String(employee.name || "").toLowerCase().includes(search) ||
      String(employee.email || "").toLowerCase().includes(search) ||
      String(employee.department || "").toLowerCase().includes(search);
      const matchesDepartment =
        departmentFilter === "All departments" ||
        employee.department === departmentFilter;
      // Archived employees leave the everyday list; the Archived filter shows them.
      const matchesStatus =
        statusFilter === "All statuses" ? employee.status !== "Archived" : employee.status === statusFilter;

      return matchesSearch && matchesDepartment && matchesStatus;
    });
  }, [employees, searchTerm, departmentFilter, statusFilter]);

  const pagination = usePagination(filteredEmployees, { resetKey: JSON.stringify([searchTerm.trim(), departmentFilter, statusFilter]), storageKey: "employees" });
  const visibleEmployees = pagination.pageItems;

  // Only HR can bulk delete, never one's own account, and a ticked employee that a filter or
  // search now hides is no longer selected, so the dialog never lists someone out of sight.
  const columnCount = canAddEmployee ? 7 : 6;
  const selectedEmployees = useMemo(() => {
    if (!canAddEmployee || !selectedIds.length) return [];
    const wanted = new Set(selectedIds);
    return filteredEmployees.filter((employee) => wanted.has(employee.id) && employee.id !== user?.id);
  }, [canAddEmployee, filteredEmployees, selectedIds, user?.id]);
  const selectedSet = useMemo(() => new Set(selectedEmployees.map((employee) => employee.id)), [selectedEmployees]);
  const selectableOnPage = canAddEmployee ? visibleEmployees.filter((employee) => employee.id !== user?.id) : [];
  const selectedOnPage = selectableOnPage.filter((employee) => selectedSet.has(employee.id)).length;
  const allOnPageSelected = selectableOnPage.length > 0 && selectedOnPage === selectableOnPage.length;
  const toggleEmployee = (id) => setSelectedIds(() => (selectedSet.has(id) ? [...selectedSet].filter((item) => item !== id) : [...selectedSet, id]));
  const togglePage = () => {
    const pageIds = selectableOnPage.map((employee) => employee.id);
    setSelectedIds(() => (allOnPageSelected
      ? [...selectedSet].filter((id) => !pageIds.includes(id))
      : [...new Set([...selectedSet, ...pageIds])]));
  };
  // A new record must not be thrown away by an accidental click outside the popup.
  const addGuard = useDiscardGuard(isModalOpen);
  const closeAddModal = async () => { if (await addGuard.mayDiscard()) setIsModalOpen(false); };

  const updateSearch = (event) => {
    setSearchTerm(event.target.value);
  };

  const updateDepartment = (event) => {
    setDepartmentFilter(event.target.value);
  };

  const updateStatus = (event) => {
    setStatusFilter(event.target.value);
  };

  const clearFilters = () => {
    setSearchTerm("");
    setDepartmentFilter("All departments");
    setStatusFilter("All statuses");
  };

  const departmentBadgeClass = (department) => DEPARTMENT_COLORS[String(department || "").trim().toLowerCase()] || "bg-slate-100 text-slate-600";

  // People without a department (WorkBuddy can add them): HR picks one right in the warning.
  const withoutDepartment = employees.filter((employee) => employee.status !== "Archived" && !String(employee.department || "").trim());
  const assignDepartment = async (employee, department) => {
    if (!department) return;
    try {
      await updateUser(employee.id, { department });
      setEmployees((current) => current.map((item) => (item.id === employee.id ? { ...item, department } : item)));
      toast.success(`${employee.name} is now in ${department}`, { theme: "dark" });
    } catch (error) {
      toast.error(error.response?.data?.message || "Could not save the department.", { theme: "dark" });
    }
  };

  // Deleted in WorkBuddy and not yet answered here. Nothing is removed until HR says so.
  const removedInWorkbuddy = employees.filter((employee) => employee.status !== "Archived" && employee.workbuddyRemoval && !employee.workbuddyRemoval.decision);
  const keepEmployee = async (employee) => {
    try {
      const response = await keepAfterWorkbuddyRemoval(employee.id);
      setEmployees((current) => current.map((item) => (item.id === employee.id ? response.data.data : item)));
      toast.success(`${employee.name} stays in HRMS`, { theme: "dark" });
    } catch (error) {
      toast.error(error.response?.data?.message || "Could not save.", { theme: "dark" });
    }
  };

  const updateForm = (event) => {
    const { name, value } = event.target;
    setForm((currentForm) => {
      if (name === "countryCode") {
        const country = employeeOptions.countries.find((item) => item.code === value);
        const previousCountry = currentForm.countryOfEmployment;
        return {
          ...currentForm,
          countryCode: value,
          countryOfEmployment: country?.name || "",
          country: currentForm.country === previousCountry ? country?.name || "" : currentForm.country,
          postalCode: "",
          pinCode: "",
          bankName: "",
          otherBankName: "",
          ifscCode: value === "IN" ? currentForm.ifscCode : "",
        };
      }
      if (name === "bankName") {
        return {
          ...currentForm,
          bankName: value,
          otherBankName: "",
        };
      }
      return { ...currentForm, [name]: value };
    });
    setFormErrors((current) => {
      const next = { ...current };
      delete next[name];
      if (name === "countryCode") {
        delete next.countryCode;
        delete next.postalCode;
        delete next.pinCode;
        delete next.bankName;
        delete next.ifscCode;
      }
      if (name === "bankName") {
        delete next.otherBankName;
      }
      return next;
    });
  };

  const fieldClass = (name) =>
    `${inputClassName} ${formErrors[name] ? "border-red-500 focus:border-red-500 focus:ring-red-100" : ""}`;

  const banks = bankOptions(
    form.countryCode,
    employeeOptions.banksByCountry?.[form.countryCode],
  );

  const uploadNewPhoto = async (employee, photo) => {
    try {
      await saveEmployeePhoto(employee.id, photo);
      setEmployeePhoto(employee.id, photo);
      setPhotoRetry(null);
    } catch (error) {
      setPhotoRetry({ employee, photo, message: photoErrorMessage(error) });
    }
  };

  const retryPhoto = async () => {
    setRetryingPhoto(true);
    await uploadNewPhoto(photoRetry.employee, photoRetry.photo);
    setRetryingPhoto(false);
  };

  const addEmployee = async (event) => {
    event.preventDefault();
    if (!canAddEmployee || savingRef.current) return;
    const submitted = { ...form, department: form.department || firstDepartment };
    const errors = validateNewEmployee(submitted);
    setFormErrors(errors);
    if (Object.keys(errors).length) return;
    let joiningDateSource;
    if (String(form.joiningDate || "").trim()) {
      const checked = validateJoiningDateSource(joiningSource, { mode: "create" });
      if (!checked.ok) {
        setShowJoiningSourceErrors(true);
        return;
      }
      joiningDateSource = checked.value;
    }
    savingRef.current = true;
    setIsSaving(true);

    try {
      const response = await createUser({
        ...submitted,
        ...(joiningDateSource ? { joiningDateSource } : {}),
        employeeId: form.employeeId || undefined,
        bankName: form.bankName === OTHER_BANK ? OTHER_BANK : form.bankName,
      });
      setEmployees((currentEmployees) => [
        response.data.data,
        ...currentEmployees,
      ]);
      const photo = newPhoto;
      setForm(initialForm);
      setJoiningSource(emptySource());
      setShowJoiningSourceErrors(false);
      setNewPhoto(null);
      setFormErrors({});
      setIsModalOpen(false);
      pagination.setPage(1);
      setLoadError("");
      toast.success("Employee added successfully", { theme: "dark" });
      if (photo) await uploadNewPhoto(response.data.data, photo);
    } catch (error) {
      const message =
        error.response?.data?.message || "Unable to add employee.";
      toast.error(message, { theme: "dark" });
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  };

  const disableEmployee = async (employee) => {
    if (disablingRef.current) return;
    if (!(await confirmAction("The record is kept and can be reactivated.", { title: `Mark ${employee.name}'s employee record as inactive?`, confirmLabel: "Mark inactive", tone: "danger" }))) return;
    disablingRef.current = true;
    setDisablingId(employee.id);

    try {
      const response = await disableUser(employee.id);
      setEmployees((currentEmployees) =>
        currentEmployees.map((item) =>
          item.id === employee.id ? response.data.data : item,
        ),
      );
      toast.success("Employee record marked inactive.", { theme: "dark" });
    } catch (error) {
      toast.error(error.response?.data?.message || "Unable to update employee record.", { theme: "dark" });
    } finally {
      disablingRef.current = false;
      setDisablingId(null);
    }
  };

  const reloadEmployees = async () => {
    try {
      const response = await getUsers(1, "all", 1000);
      setEmployees(response.data.data.users);
    } catch {
      toast.info("Saved, but the employee list could not be refreshed.");
    }
  };

  // Read-only check on the server: validation and duplicates, nothing is saved.
  // The one common source for the whole file. Left empty it is not sent (the server asks for it only if a row has a
  // joining date); half-filled, it is refused here with the same message the server uses.
  const commonSource = () => {
    if (sourceIsBlank(importSource)) return undefined;
    const checked = validateJoiningDateSource(importSource, { mode: "import" });
    if (!checked.ok) {
      setShowImportSourceErrors(true);
      throw new Error(checked.error);
    }
    return checked.value;
  };

  const previewEmployeeContent = async (content, fileName) =>
    (await importEmployeesCsv(content, { dryRun: true, joiningDateSource: commonSource(), fileName })).data.data;

  const importEmployeeContent = async (content, fileName) => {
    const response = await importEmployeesCsv(content, { joiningDateSource: commonSource(), fileName });
    const result = response.data.data;
    toast.success(`Import finished: ${result.imported} imported, ${result.duplicates} duplicates, ${result.skipped} skipped, ${result.failed} failed.`, { theme: "dark" });
    if (result.imported) {
      try {
        const employeesResponse = await getUsers(1, "all", 1000);
        setEmployees(employeesResponse.data.data.users);
      } catch {
        toast.info("Import completed, but the employee list could not be refreshed.", { theme: "dark" });
      }
    }
    return result;
  };

  return (
    <>
    <UserLayout>
      <div className="space-y-6">
        <BackButton />
        <PageHeader title="Employee Management" description="Search, filter and manage your employee directory." />

        {removedInWorkbuddy.length > 0 && (
          <section role="alert" className="rounded-2xl bg-red-50 p-5 ring-1 ring-red-200">
            <p className="flex items-center gap-2 text-sm font-semibold text-red-800">
              <AlertTriangle size={18} />
              Removed from WorkBuddy. Remove from HRMS too?
            </p>
            <ul className="mt-3 max-h-72 space-y-2 overflow-y-auto">
              {removedInWorkbuddy.map((employee) => (
                <li key={employee.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white px-4 py-2 text-sm text-slate-700">
                  <span><span className="font-semibold">{employee.name}</span> · {employee.email}</span>
                  {canAddEmployee && (
                    <span className="flex gap-2">
                      <button type="button" onClick={() => setManaging({ employee, action: "delete" })} className="rounded-xl bg-red-600 px-3 py-2 font-semibold text-white hover:bg-red-700">
                        Remove from HRMS
                      </button>
                      <button type="button" onClick={() => keepEmployee(employee)} className="rounded-xl border border-slate-200 px-3 py-2 font-semibold hover:bg-slate-50">
                        Keep in HRMS
                      </button>
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        {withoutDepartment.length > 0 && (
          <section role="alert" className="rounded-2xl bg-amber-50 p-5 ring-1 ring-amber-200">
            <p className="flex items-center gap-2 text-sm font-semibold text-amber-800">
              <AlertTriangle size={18} />
              {withoutDepartment.length === 1 ? "1 employee has" : `${withoutDepartment.length} employees have`} no department assigned yet.
            </p>
            <ul className="mt-3 max-h-72 space-y-2 overflow-y-auto">
              {withoutDepartment.map((employee) => (
                <li key={employee.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white px-4 py-2 text-sm text-slate-700">
                  <span><span className="font-semibold">{employee.name}</span> · {employee.email}</span>
                  {canAddEmployee && (
                    <select
                      aria-label={`Department for ${employee.name}`}
                      value=""
                      onChange={(event) => assignDepartment(employee, event.target.value)}
                      className="rounded-xl border border-slate-200 px-3 py-2 outline-none focus:border-teal-500"
                    >
                      <option value="">Select department</option>
                      {managedChoices.map((option) => <option key={option} value={option}>{option}</option>)}
                    </select>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200/70">
          <div className="flex flex-col gap-4 lg:flex-row lg:flex-wrap lg:items-center">
            <div className="relative flex-1 lg:min-w-64">
              <Search
                size={19}
                className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-slate-400"
              />
              <input
                type="search"
                value={searchTerm}
                onChange={updateSearch}
                placeholder="Search by name, email or department..."
                className={`${inputClassName} mt-0 pl-11`}
              />
            </div>

            <select
              value={departmentFilter}
              onChange={updateDepartment}
              className={`${inputClassName} mt-0 lg:w-52`}
              aria-label="Filter by department"
            >
              <option>All departments</option>
              {departmentChoices.map((department) => <option key={department}>{department}</option>)}
            </select>

            <select
              value={statusFilter}
              onChange={updateStatus}
              className={`${inputClassName} mt-0 lg:w-44`}
              aria-label="Filter by status"
            >
              <option>All statuses</option>
              <option>Active</option>
              <option>Not Active</option>
              <option>Archived</option>
            </select>

            <button
              type="button"
              onClick={clearFilters}
              disabled={
                !searchTerm &&
                departmentFilter === "All departments" &&
                statusFilter === "All statuses"
              }
              className="rounded-xl border border-slate-200 px-4 py-3 text-sm font-semibold text-slate-600 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Clear
            </button>

            {canAddEmployee && (
              <>
                <button
                  type="button"
                  onClick={() => setIsImportOpen(true)}
                  className="flex items-center justify-center gap-2 rounded-xl border border-teal-200 px-4 py-3 text-sm font-semibold text-teal-800 transition hover:bg-teal-50"
                  title="Import employees from a CSV or Excel file"
                >
                  <Download size={16} aria-hidden="true" />
                  Import
                </button>
                <button
                  type="button"
                disabled={!employeeOptions.countries.length}
                onClick={() => {
                  setForm(initialForm);
                  setJoiningSource(emptySource());
                  setShowJoiningSourceErrors(false);
                  setNewPhoto(null);
                  setFormErrors({});
                  setIsModalOpen(true);
                }}
                  className="flex items-center justify-center gap-2 rounded-xl bg-teal-700 px-5 py-3 text-sm font-semibold text-white transition hover:bg-teal-800"
                >
                  <Plus size={16} aria-hidden="true" />
                  Add employee
                </button>
              </>
            )}
          </div>
          {canAddEmployee && (
            <p className="mt-4 text-xs leading-5 text-slate-500">
              <strong>Required fields:</strong> Name, Email, Department, Role, and Status.{" "}
              <strong>Optional:</strong> All other employee profile details including birthday, address, contact, employment dates, and bank details. 
              Employee ID may be left blank for automatic assignment. Imports are limited to 2 MB and 1,000 data rows.
            </p>
          )}
        </section>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-slate-500">Export follows the search and filters above. Bank details are not included.</p>
          <ExportControl
            label="Export employees"
            count={filteredEmployees.length}
            disabled={isLoading || Boolean(loadError)}
            fileName="employees"
            sheetName="Employees"
            report={() => employeeReport(filteredEmployees)}
          />
        </div>

        {photoRetry && (
          <div role="alert" data-testid="photo-retry" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-5 py-3 text-sm text-amber-900">
            <p><strong>{photoRetry.employee.name}</strong> was added, but the profile photo was not saved. {photoRetry.message}</p>
            <div className="flex gap-2">
              <button type="button" onClick={retryPhoto} disabled={retryingPhoto} className="rounded-xl bg-amber-700 px-3 py-2 text-sm font-semibold text-white hover:bg-amber-800 disabled:opacity-60">{retryingPhoto ? "Uploading..." : "Retry photo upload"}</button>
              <button type="button" onClick={() => setPhotoRetry(null)} disabled={retryingPhoto} className="rounded-xl px-3 py-2 text-sm font-semibold text-amber-900 hover:bg-amber-100">Dismiss</button>
            </div>
          </div>
        )}

        <section className="overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-slate-200/70">
          {selectedEmployees.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 bg-red-50 px-6 py-3" data-testid="bulk-bar">
              <p className="text-sm font-semibold text-slate-800" role="status">{selectedEmployees.length} selected</p>
              <div className="flex gap-2">
                <button type="button" onClick={() => setSelectedIds([])} className="rounded-xl px-3 py-2 text-sm font-semibold text-slate-600 hover:bg-white">
                  Clear selection
                </button>
                <button type="button" onClick={() => setBulkDeleting(selectedEmployees)} className="inline-flex items-center gap-2 rounded-xl bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700">
                  <Trash2 size={16} aria-hidden="true" /> Delete selected ({selectedEmployees.length})
                </button>
              </div>
            </div>
          )}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500 text-center">
                <tr>
                  {canAddEmployee && (
                    <th className="w-10 px-4 py-4">
                      <input
                        type="checkbox"
                        aria-label="Select all employees on this page"
                        title="Select all employees on this page"
                        checked={allOnPageSelected}
                        ref={(element) => { if (element) element.indeterminate = selectedOnPage > 0 && !allOnPageSelected; }}
                        disabled={isLoading || selectableOnPage.length === 0}
                        onChange={togglePage}
                        className="h-4 w-4 cursor-pointer"
                      />
                    </th>
                  )}
                  <th className="px-3 py-4 font-semibold">Name</th>
                  <th className="px-3 py-4 font-semibold">Email</th>
                  <th className="px-3 py-4 font-semibold">Role</th>
                  <th className="px-3 py-4 font-semibold">Department</th>
                  <th className="px-3 py-4 font-semibold">Actions</th>
                  <th className="px-3 py-4 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-center">
                {isLoading ? (
                  <tr>
                    <td colSpan={columnCount} className="px-6 py-12 text-center text-sm text-slate-500"><div className="table-state">
                      <Loading variant="centre" label="Loading employees..." /></div>
                    </td>
                  </tr>
                ) : loadError ? (
                  <tr>
                    <td colSpan={columnCount} className="px-6 py-8"><div className="table-state">
                      <LoadError message={loadError} onRetry={retryLoad} /></div>
                    </td>
                  </tr>
                ) : visibleEmployees.length > 0 ? (
                  visibleEmployees.map((employee) => (
                    <tr
                      key={employee.id}
                      className={`transition hover:bg-slate-50 ${selectedSet.has(employee.id) ? "bg-red-50/50" : ""}`}
                    >
                      {canAddEmployee && (
                        <td className="w-10 px-4 py-4">
                          <input
                            type="checkbox"
                            aria-label={`Select ${employee.name}`}
                            title={employee.id === user?.id ? "You cannot delete your own account" : undefined}
                            checked={selectedSet.has(employee.id)}
                            disabled={employee.id === user?.id}
                            onChange={() => toggleEmployee(employee.id)}
                            className="h-4 w-4 cursor-pointer disabled:cursor-not-allowed"
                          />
                        </td>
                      )}
                      <td className="px-3 py-4 font-semibold text-slate-800">
                        <span className="flex items-center justify-center gap-2">
                          <EmployeeAvatar id={employee.id} name={employee.name} />
                          <Link to={`/employees/${encodeURIComponent(employee.id)}`} className="text-slate-800 underline-offset-2 hover:text-teal-700 hover:underline focus-visible:underline">{employee.name}</Link>
                        </span>
                        {!isEmployeeBankDetailsComplete(employee) && (
                          <span className="mt-1 flex items-center justify-center gap-1 text-xs font-medium text-amber-700">
                            <AlertTriangle size={13} /> Bank details incomplete
                          </span>
                        )}
                      </td>
                      <td className="break-all px-3 py-4 text-sm text-slate-500">
                        {employee.email}
                      </td>
                      <td className="px-3 py-4 text-sm text-slate-600">
                        {employee.role}
                      </td>
                      <td className="px-3 py-4">
                        <span
                          className={`rounded-full px-3 py-1 text-xs font-semibold ${departmentBadgeClass(
                            employee.department,
                          )}`}
                        >
                          {employee.department || "Not assigned"}
                        </span>
                      </td>
                      <td className="px-3 py-4">
                        <div className="flex justify-center gap-2">
                          <button
                            type="button"
                            title="View employee"
                            onClick={() => navigate(`/employees/${employee.id}`)}
                            className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-teal-700"
                          >
                            <Eye size={17} />
                          </button>
                          <button
                            type="button"
                            title="Edit employee"
                            onClick={() => setEditingEmployee(employee)}
                            aria-label={`Edit ${employee.name}`}
                            className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-blue-700"
                          >
                            <Pencil size={17} />
                          </button>
                          <button
                            type="button"
                            title="Mark employee record inactive"
                            disabled={employee.status !== "Active" || disablingId === employee.id || employee.isAuthenticationLinked}
                            onClick={() => disableEmployee(employee)}
                            className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-red-700 disabled:cursor-not-allowed disabled:opacity-30"
                            aria-label="Mark employee record inactive"
                          >
                            <Ban size={17} />
                          </button>
                          {canAddEmployee && (employee.status === "Archived" ? (
                            <button
                              type="button"
                              title="Restore employee"
                              onClick={() => setManaging({ employee, action: "restore" })}
                              aria-label={`Restore ${employee.name}`}
                              className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-teal-700"
                            >
                              <RotateCcw size={17} />
                            </button>
                          ) : (
                            <button
                              type="button"
                              title={employee.id === user?.id ? "You cannot archive your own account" : "Archive employee"}
                              disabled={employee.id === user?.id}
                              onClick={() => setManaging({ employee, action: "archive" })}
                              aria-label={`Archive ${employee.name}`}
                              className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-amber-700 disabled:cursor-not-allowed disabled:opacity-30"
                            >
                              <Archive size={17} />
                            </button>
                          ))}
                          {canAddEmployee && (
                            <button
                              type="button"
                              title={employee.id === user?.id ? "You cannot delete your own account" : "Delete employee profile or data"}
                              disabled={employee.id === user?.id}
                              onClick={() => setManaging({ employee, action: "delete" })}
                              aria-label={`Delete ${employee.name}`}
                              className="rounded-lg p-2 text-slate-500 hover:bg-red-50 hover:text-red-700 disabled:cursor-not-allowed disabled:opacity-30"
                            >
                              <Trash2 size={17} />
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-4">
                        <span
                          className={`rounded-full px-3 py-1 text-xs font-semibold ${
                            employee.status === "Active"
                              ? "bg-emerald-100 text-emerald-700"
                              : employee.status === "Archived"
                                ? "bg-amber-100 text-amber-800"
                                : "bg-slate-100 text-slate-500"
                          }`}
                        >
                          {employee.status}
                        </span>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td
                      colSpan={columnCount}
                      className="px-6 py-12 text-center text-sm text-slate-500"
                    ><div className="table-state">
                      {employees.length > 0 && <NoResultsArt />}
                      No employees match your search or filters.</div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <Pagination pagination={pagination} noun="employees" always className="border-t border-slate-100 !px-6" />
        </section>
      </div>

      {isModalOpen && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/50 p-4"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeAddModal();
          }}
        >
          <div
            {...addGuard.panelProps}
            className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white p-6 shadow-xl"
            role="dialog"
            aria-modal="true"
            aria-labelledby="add-employee-title"
          >
            <div className="mb-5 flex items-center justify-between">
              <div>
                <h2
                  id="add-employee-title"
                  className="text-2xl font-bold text-slate-800"
                >
                  Add employee
                </h2>
                <p className="mt-1 text-sm text-slate-500">
                  Add a new employee to this directory.
                </p>
              </div>
              <button
                type="button"
                onClick={closeAddModal}
                className="rounded-lg p-2 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                aria-label="Close add employee dialog"
              >
                <X size={20} />
              </button>
            </div>

            <form noValidate onSubmit={addEmployee} className="grid gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <EmployeePhotoField photo={newPhoto} onChange={setNewPhoto} name={form.name} disabled={isSaving} />
              </div>

              <label className="block text-sm font-semibold text-slate-700">
                Employee ID (optional)
                <input
                  name="employeeId"
                  value={form.employeeId}
                  onChange={updateForm}
                  className={fieldClass("employeeId")}
                  placeholder="EMP001"
                  aria-invalid={Boolean(formErrors.employeeId)}
                  aria-describedby={formErrors.employeeId ? "employeeId-error" : undefined}
                />
                <FieldError errors={formErrors} name="employeeId" />
              </label>

              <label className="block text-sm font-semibold text-slate-700">
                Name
                <input
                  required
                  name="name"
                  value={form.name}
                  onChange={updateForm}
                  className={fieldClass("name")}
                  placeholder="Employee name"
                  aria-invalid={Boolean(formErrors.name)}
                  aria-describedby={formErrors.name ? "name-error" : undefined}
                />
                <FieldError errors={formErrors} name="name" />
              </label>

              <label className="block text-sm font-semibold text-slate-700">
                Email
                <input
                  required
                  type="email"
                  name="email"
                  value={form.email}
                  onChange={updateForm}
                  className={fieldClass("email")}
                  placeholder="employee@example.com"
                  aria-invalid={Boolean(formErrors.email)}
                  aria-describedby={formErrors.email ? "email-error" : undefined}
                />
                <FieldError errors={formErrors} name="email" />
              </label>

              <label className="block text-sm font-semibold text-slate-700">
                Phone number
                <input
                  required
                  type="tel"
                  name="phone"
                  value={form.phone}
                  onChange={updateForm}
                  className={fieldClass("phone")}
                  placeholder="+94 77 123 4567"
                  aria-invalid={Boolean(formErrors.phone)}
                  aria-describedby={formErrors.phone ? "phone-error" : undefined}
                />
                <FieldError errors={formErrors} name="phone" />
              </label>

              <label className="block text-sm font-semibold text-slate-700">
                Personal email (optional)
                <input
                  type="email"
                  name="personalEmail"
                  value={form.personalEmail}
                  onChange={updateForm}
                  className={fieldClass("personalEmail")}
                  aria-invalid={Boolean(formErrors.personalEmail)}
                  aria-describedby={formErrors.personalEmail ? "personalEmail-error" : undefined}
                />
                <FieldError errors={formErrors} name="personalEmail" />
              </label>

              <div className="grid gap-4 sm:grid-cols-2 sm:col-span-2">
                <label className="block text-sm font-semibold text-slate-700">
                  Role
                  <select
                    required
                    name="role"
                    value={form.role}
                    onChange={updateForm}
                    className={fieldClass("role")}
                    aria-invalid={Boolean(formErrors.role)}
                    aria-describedby={formErrors.role ? "role-error" : undefined}
                  >
                    {[...new Set(["Employee", ...employeeOptions.roles])].map((role) => (
                      <option key={role}>{role}</option>
                    ))}
                  </select>
                  <FieldError errors={formErrors} name="role" />
                </label>

                <label className="block text-sm font-semibold text-slate-700">
                  Department
                  <select
                    required
                    name="department"
                    value={form.department || firstDepartment}
                    onChange={updateForm}
                    className={fieldClass("department")}
                    aria-invalid={Boolean(formErrors.department)}
                    aria-describedby={formErrors.department ? "department-error" : undefined}
                  >
                    {!form.department && !firstDepartment && <option value="">Choose a department</option>}
                    {departmentOptions([...departmentChoices, form.department]).map((department) => (
                      <option key={department}>{department}</option>
                    ))}
                  </select>
                  <FieldError errors={formErrors} name="department" />
                </label>

                <label className="block text-sm font-semibold text-slate-700">
                  Status
                  <select
                    required
                    name="status"
                    value={form.status}
                    onChange={updateForm}
                    className={fieldClass("status")}
                    aria-invalid={Boolean(formErrors.status)}
                    aria-describedby={formErrors.status ? "status-error" : undefined}
                  >
                    <option>Active</option>
                    <option>Not Active</option>
                  </select>
                  <FieldError errors={formErrors} name="status" />
                </label>
              </div>

              <div className="sm:col-span-2">
                <h3 className="font-semibold text-slate-800">Employment and bank details</h3>
                <p className="mt-1 text-xs text-slate-500">Bank codes are required only where the country-specific payment workflow needs them.</p>
              </div>

              <label className="block text-sm font-semibold text-slate-700">
                Country of employment
                <select
                  required
                  name="countryCode"
                  value={form.countryCode}
                  onChange={updateForm}
                  className={fieldClass("countryCode")}
                  aria-invalid={Boolean(formErrors.countryCode)}
                  aria-describedby={formErrors.countryCode ? "countryCode-error" : undefined}
                >
                  {employeeOptions.countries.map((country) => (
                    <option key={country.code} value={country.code}>{country.name}</option>
                  ))}
                </select>
                <FieldError errors={formErrors} name="countryCode" />
              </label>

              <label className="block text-sm font-semibold text-slate-700">
                Designation
                <input
                  required
                  maxLength={100}
                  name="designation"
                  value={form.designation}
                  onChange={updateForm}
                  className={fieldClass("designation")}
                  aria-invalid={Boolean(formErrors.designation)}
                  aria-describedby={formErrors.designation ? "designation-error" : undefined}
                />
                <FieldError errors={formErrors} name="designation" />
              </label>

              <label className="block text-sm font-semibold text-slate-700">
                Title (optional)
                <select name="title" value={form.title} onChange={updateForm} className={inputClassName}>
                  <option value="">Not set</option>
                  {["Mr.", "Ms.", "Mrs.", "Miss", "Dr."].map((title) => <option key={title}>{title}</option>)}
                </select>
              </label>

              <label className="block text-sm font-semibold text-slate-700">
                Assigned team lead (optional)
                <select name="assignedTeamLead" value={form.assignedTeamLead} onChange={updateForm} className={inputClassName}>
                  {[...new Set(["Not assigned", ...employeeOptions.assignedTeamLeads])].map((teamLead) => (
                    <option key={teamLead}>{teamLead}</option>
                  ))}
                </select>
              </label>

              <label className="block text-sm font-semibold text-slate-700">
                Joining date
                <input
                  required
                  type="date"
                  name="joiningDate"
                  value={form.joiningDate}
                  onChange={updateForm}
                  className={fieldClass("joiningDate")}
                  aria-invalid={Boolean(formErrors.joiningDate)}
                  aria-describedby={formErrors.joiningDate ? "joiningDate-error" : undefined}
                />
                <FieldError errors={formErrors} name="joiningDate" />
              </label>
              {String(form.joiningDate || "").trim() && (
                <JoiningDateSourceFields mode="create" value={joiningSource} onChange={setJoiningSource} showErrors={showJoiningSourceErrors} testId="add-joining-source" />
              )}

              <label className="block text-sm font-semibold text-slate-700">
                Last working day (optional)
                <input type="date" name="lastWorkingDate" value={form.lastWorkingDate} onChange={updateForm} className={fieldClass("lastWorkingDate")} aria-invalid={Boolean(formErrors.lastWorkingDate)} aria-describedby={formErrors.lastWorkingDate ? "lastWorkingDate-error" : undefined} />
                <FieldError errors={formErrors} name="lastWorkingDate" />
              </label>

              <label className="block text-sm font-semibold text-slate-700">
                Date of birth (optional)
                <input type="date" max={userToday()} name="dateOfBirth" value={form.dateOfBirth} onChange={updateForm} className={fieldClass("dateOfBirth")} aria-invalid={Boolean(formErrors.dateOfBirth)} aria-describedby={formErrors.dateOfBirth ? "dateOfBirth-error" : undefined} />
                <FieldError errors={formErrors} name="dateOfBirth" />
              </label>

              <label className="block text-sm font-semibold text-slate-700">
                National ID (optional)
                <input maxLength={50} name="nationalId" value={form.nationalId} onChange={updateForm} className={inputClassName} />
              </label>

              <div className="border-t border-slate-200 pt-4 sm:col-span-2">
                <h3 className="font-semibold text-slate-800">Address</h3>
              </div>

              <label className="block text-sm font-semibold text-slate-700 sm:col-span-2">
                Address
                <textarea
                  required
                  maxLength={250}
                  rows={2}
                  name="address"
                  value={form.address}
                  onChange={updateForm}
                  className={fieldClass("address")}
                  aria-invalid={Boolean(formErrors.address)}
                  aria-describedby={formErrors.address ? "address-error" : undefined}
                />
                <FieldError errors={formErrors} name="address" />
              </label>

              <label className="block text-sm font-semibold text-slate-700">
                City
                <input
                  required
                  maxLength={100}
                  name="city"
                  value={form.city}
                  onChange={updateForm}
                  className={fieldClass("city")}
                  aria-invalid={Boolean(formErrors.city)}
                  aria-describedby={formErrors.city ? "city-error" : undefined}
                />
                <FieldError errors={formErrors} name="city" />
              </label>

              <label className="block text-sm font-semibold text-slate-700">
                Country
                <input
                  required
                  maxLength={100}
                  name="country"
                  value={form.country}
                  onChange={updateForm}
                  className={fieldClass("country")}
                  aria-invalid={Boolean(formErrors.country)}
                  aria-describedby={formErrors.country ? "country-error" : undefined}
                />
                <FieldError errors={formErrors} name="country" />
              </label>

              {form.countryCode === "LK" ? (
                <label className="block text-sm font-semibold text-slate-700">
                  Postal code
                  <input
                    required
                    inputMode="numeric"
                    maxLength={5}
                    name="postalCode"
                    value={form.postalCode}
                    onChange={updateForm}
                    className={fieldClass("postalCode")}
                    aria-invalid={Boolean(formErrors.postalCode)}
                    aria-describedby={formErrors.postalCode ? "postalCode-error" : undefined}
                  />
                  <FieldError errors={formErrors} name="postalCode" />
                </label>
              ) : (
                <label className="block text-sm font-semibold text-slate-700">
                  PIN code
                  <input
                    required
                    inputMode="numeric"
                    maxLength={6}
                    name="pinCode"
                    value={form.pinCode}
                    onChange={updateForm}
                    className={fieldClass("pinCode")}
                    aria-invalid={Boolean(formErrors.pinCode)}
                    aria-describedby={formErrors.pinCode ? "pinCode-error" : undefined}
                  />
                  <FieldError errors={formErrors} name="pinCode" />
                </label>
              )}
              <label className="block text-sm font-semibold text-slate-700">
                Bank
                <select
                  required
                  name="bankName"
                  value={form.bankName}
                  onChange={updateForm}
                  className={fieldClass("bankName")}
                  aria-invalid={Boolean(formErrors.bankName)}
                  aria-describedby={formErrors.bankName ? "bankName-error" : undefined}
                >
                  <option value="">Select a bank</option>
                  {banks.map((bank) => <option key={bank}>{bank}</option>)}
                  <option value={OTHER_BANK}>{OTHER_BANK}</option>
                </select>
                <FieldError errors={formErrors} name="bankName" />
              </label>

              {form.bankName === OTHER_BANK && (
                <label className="block text-sm font-semibold text-slate-700">
                  Other bank name
                  <input
                    required
                    maxLength={80}
                    name="otherBankName"
                    value={form.otherBankName}
                    onChange={updateForm}
                    className={fieldClass("otherBankName")}
                    placeholder="Enter the bank name"
                    aria-invalid={Boolean(formErrors.otherBankName)}
                    aria-describedby={formErrors.otherBankName ? "otherBankName-error" : undefined}
                  />
                  <FieldError errors={formErrors} name="otherBankName" />
                </label>
              )}

              <label className="block text-sm font-semibold text-slate-700">
                Account holder name
                <input
                  required
                  maxLength={120}
                  name="accountHolderName"
                  value={form.accountHolderName}
                  onChange={updateForm}
                  className={fieldClass("accountHolderName")}
                  aria-invalid={Boolean(formErrors.accountHolderName)}
                  aria-describedby={formErrors.accountHolderName ? "accountHolderName-error" : undefined}
                />
                <FieldError errors={formErrors} name="accountHolderName" />
              </label>

              <label className="block text-sm font-semibold text-slate-700">
                Account number
                <input
                  required
                  inputMode="numeric"
                  autoComplete="off"
                  pattern="[0-9 -]{6,24}"
                  title="6 to 20 digits"
                  name="accountNumber"
                  value={form.accountNumber}
                  onChange={updateForm}
                  className={fieldClass("accountNumber")}
                  aria-invalid={Boolean(formErrors.accountNumber)}
                  aria-describedby={formErrors.accountNumber ? "accountNumber-error" : undefined}
                />
                <FieldError errors={formErrors} name="accountNumber" />
              </label>

              <label className="block text-sm font-semibold text-slate-700">
                Bank branch
                <input
                  maxLength={100}
                  name="bankBranch"
                  value={form.bankBranch}
                  onChange={updateForm}
                  className={inputClassName}
                />
              </label>

              <label className="block text-sm font-semibold text-slate-700">
                Bank code (if applicable)
                <input maxLength={20} name="bankCode" value={form.bankCode} onChange={updateForm} className={inputClassName} />
              </label>

              <label className="block text-sm font-semibold text-slate-700">
                {form.countryCode === "IN" ? "Branch code" : "Branch code (if applicable)"}
                <input
                  maxLength={20}
                  name="bankBranchCode"
                  value={form.bankBranchCode}
                  onChange={updateForm}
                  className={inputClassName}
                />
              </label>

              <label className="block text-sm font-semibold text-slate-700">
                MICR code (if applicable)
                <input maxLength={20} name="micrCode" value={form.micrCode} onChange={updateForm} className={inputClassName} />
              </label>

              {form.countryCode === "IN" && (
                <label className="block text-sm font-semibold text-slate-700">
                  IFSC code
                  <input
                    required
                    maxLength={11}
                    name="ifscCode"
                    value={form.ifscCode}
                    onChange={updateForm}
                    className={fieldClass("ifscCode")}
                    placeholder="e.g. HDFC0001234"
                    aria-invalid={Boolean(formErrors.ifscCode)}
                    aria-describedby={formErrors.ifscCode ? "ifscCode-error" : undefined}
                  />
                  <FieldError errors={formErrors} name="ifscCode" />
                </label>
              )}

              <div className="flex justify-end gap-3 pt-3 sm:col-span-2">
                <button
                  type="button"
                  data-dismiss
                  onClick={() => setIsModalOpen(false)}
                  className="rounded-xl px-4 py-3 text-sm font-semibold text-slate-600 transition hover:bg-slate-100"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="rounded-xl bg-teal-700 px-5 py-3 text-sm font-semibold text-white transition hover:bg-teal-800 disabled:cursor-wait disabled:opacity-60"
                >
                  {isSaving ? "Adding..." : "Add employee"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </UserLayout>
    {editingEmployee && (
      <Modal title={`Edit ${editingEmployee.name}`} description="Change details and save. The account number stays hidden until you unlock it." size="lg" onClose={() => setEditingEmployee(null)}>
        <EmployeeEditForm
          key={editingEmployee.id}
          id={editingEmployee.id}
          onCancel={() => setEditingEmployee(null)}
          onSaved={async () => { setEditingEmployee(null); await reloadEmployees(); }}
        />
      </Modal>
    )}
    {managing && canAddEmployee && (
      <EmployeeDeletionDialog
        employee={managing.employee}
        initialAction={managing.action}
        isOpen
        onClose={() => setManaging(null)}
        onSuccess={async () => { await reloadEmployees(); }}
      />
    )}
    {bulkDeleting && canAddEmployee && (
      <BulkEmployeeDeleteDialog
        employees={bulkDeleting}
        currentUserId={user?.id}
        onClose={() => setBulkDeleting(null)}
        onDone={async () => {
          setBulkDeleting(null);
          setSelectedIds([]);
          await reloadEmployees();
        }}
      />
    )}
    {isImportOpen && canAddEmployee && (
      <div className="fixed inset-0 z-[70] flex items-start justify-center overflow-y-auto bg-slate-900/50 p-4" role="presentation">
        <div className="my-6 w-full max-w-5xl rounded-2xl bg-white p-4 shadow-xl sm:p-6" role="dialog" aria-modal="true" aria-labelledby="import-employees-title">
          <div className="mb-4 flex items-start justify-between gap-3">
            <div>
              <h2 id="import-employees-title" className="text-xl font-bold text-slate-800">Import employees</h2>
              <p className="mt-1 text-sm text-slate-500">
                Add many employees from a CSV or Excel file. <strong>Required:</strong> Name, Email, Department, Role, Status. 
                <strong>Optional:</strong> All other profile details including birthday. Records are validated before saving.
              </p>
            </div>
            <button type="button" onClick={() => setIsImportOpen(false)} aria-label="Close import" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-800"><X size={18} /></button>
          </div>
          <ol className="mb-4 grid gap-2 text-sm text-slate-600 sm:grid-cols-3">
            <li className="alert alert-info"><strong>1. Template.</strong> Download the CSV or Excel template. Only Name, Email, Department, Role, and Status are required.</li>
            <li className="alert alert-info"><strong>2. Upload and check.</strong> Validation errors, duplicate IDs and duplicate emails are shown per row.</li>
            <li className="alert alert-info"><strong>3. Import.</strong> Only valid rows are saved. Invalid and duplicate rows are skipped and listed; fix them and import that file again. If no row is valid, the Import button stays off. Leave Employee ID blank for automatic assignment.</li>
          </ol>
          <div className="mb-4">
            <JoiningDateSourceFields
              mode="import"
              value={importSource}
              onChange={setImportSource}
              showErrors={showImportSourceErrors}
              testId="import-joining-source"
              title="Source of the joining dates in this file"
              note="Needed when any row has a joining date. The same source applies to every row that has one, and is recorded with each new employee. Leave it empty if the file has no joining dates."
            />
          </div>
          <CsvImportPanel
            title="Employee file"
            description={`Required: Name, Email, Department, Role, Status ('Active', 'active', 'Not Active', or 'inactive'). Department must be one of: ${departmentList(departmentChoices)}. Optional: Birthday and all other profile fields. Keep the header row. Excel date cells are converted automatically.`}
            columns={employeeImportColumns}
            requiredHeaderGroups={employeeImportRequiredHeaders}
            validateRow={checkImportRow}
            columnLists={{ department: managedChoices }}
            templateName="employee-import-template.csv"
            excel
            dateColumns={["dateOfBirth", "joiningDate", "lastWorkingDate"]}
            sampleRow={{
                        employeeId: "",
                        name: "Example Employee",
                        email: "example.employee@example.test",
                        role: "Employee",
                        department: firstDepartment,
                        status: "Active",
                        countryOfEmployment: "Sri Lanka",
                        countryCode: "LK",
                        address: "123 Example Street",
                        city: "Colombo",
                        country: "Sri Lanka",
                        postalCode: "00100",
                        pinCode: "",
                        phone: "+94 77 123 4567",
                        personalEmail: "example.personal@example.test",
                        dateOfBirth: "",
                        nationalId: "",
                        bankName: "People's Bank",
                        otherBankName: "",
                        accountHolderName: "Example Employee",
                        accountNumber: "1234567890",
                        bankBranch: "Colombo",
                        bankCode: "",
                        bankBranchCode: "",
                        micrCode: "",
                        ifscCode: "",
                        joiningDate: "2026-01-01",
                        lastWorkingDate: "",
                        assignedTeamLead: "Not assigned",
                        title: "",
                        designation: "Coordinator",
                      }}
            onPreview={previewEmployeeContent}
            onImport={importEmployeeContent}
          />
        </div>
      </div>
    )}
    </>
  );
}

export default Employees;