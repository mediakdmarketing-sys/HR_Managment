// The heading and content of a sign-in or password page. The frame around it is AuthLayout.
function AuthShell({ title, subtitle, children }) {
  return (
    <>
      <h1 className="ink display auth-title">{title}</h1>
      {subtitle && <p className="muted mt-2">{subtitle}</p>}
      {children}
    </>
  );
}

export default AuthShell;
