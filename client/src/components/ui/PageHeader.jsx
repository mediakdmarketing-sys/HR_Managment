// The one heading every page inside the app uses: title, a short line under it, and the page's
// own controls on the right.
const PageHeader = ({ eyebrow, title, description, children }) => (
  <header className="flex flex-wrap items-end justify-between gap-4">
    <div className="min-w-0">
      {eyebrow && <p className="text-sm font-semibold text-teal-700">{eyebrow}</p>}
      <h1 className="text-2xl font-bold text-slate-800 sm:text-3xl">{title}</h1>
      {description && <p className="mt-1 max-w-3xl text-sm text-slate-500">{description}</p>}
    </div>
    {children}
  </header>
);

export default PageHeader;
