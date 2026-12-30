// The one "this could not be loaded" box: what went wrong, and a way to ask again.
import { RotateCw } from "lucide-react";
import Button from "./Button";

export default function LoadError({ message, onRetry, className = "" }) {
  return (
    <div role="alert" data-testid="load-error" className={`flex flex-wrap items-center justify-between gap-3 rounded-xl bg-red-50 p-4 text-left text-sm font-medium text-red-700 ${className}`}>
      <span className="min-w-0 break-words">{message}</span>
      <Button size="sm" variant="secondary" icon={RotateCw} onClick={onRetry}>Try again</Button>
    </div>
  );
}
