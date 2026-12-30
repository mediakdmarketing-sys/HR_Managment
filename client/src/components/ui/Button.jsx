import { Loader2 } from "lucide-react";

const VARIANTS = {
  primary: "bg-teal-700 text-white hover:bg-teal-800 border border-transparent",
  secondary: "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50",
  danger: "border border-red-200 bg-white text-red-700 hover:bg-red-50",
  ghost: "border border-transparent text-teal-700 hover:bg-teal-50",
  delete: "btn-delete",
};
const SIZES = {
  sm: "gap-1.5 rounded-lg px-2.5 py-1.5 text-xs",
  md: "gap-1.5 rounded-xl px-3.5 py-2 text-sm",
};

// A real button with consistent size, focus ring, disabled and loading states.
const Button = ({ variant = "primary", size = "md", icon: Icon, loading = false, disabled, children, className = "", type = "button", ...props }) => (
  <button
    type={type}
    disabled={disabled || loading}
    aria-busy={loading || undefined}
    className={`inline-flex items-center justify-center font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50 ${VARIANTS[variant]} ${SIZES[size]} ${className}`}
    {...props}
  >
    {loading ? <Loader2 size={size === "sm" ? 13 : 15} className="animate-spin" aria-hidden="true" /> : Icon && <Icon size={size === "sm" ? 13 : 15} aria-hidden="true" />}
    {children}
  </button>
);

export default Button;
