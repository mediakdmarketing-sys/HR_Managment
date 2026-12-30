// An input with a floating label and an animated error message.
export default function Field({ id, label, icon: Icon, error, attempt, children, ...input }) {
  return (
    <div className={`field ${error ? "has-error" : ""}`}>
      <div className="field-box">
        <Icon className="field-icon" size={20} aria-hidden="true" />
        <input id={id} placeholder={label} aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-error` : undefined} {...input} />
        <label htmlFor={id}>{label}</label>
        {children}
      </div>
      {error && <p key={attempt} id={`${id}-error`} className="field-error" role="alert">{error}</p>}
    </div>
  );
}
