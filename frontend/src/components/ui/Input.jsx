import { useId } from 'react';

function useFieldIds(id, hint) {
  const generated = useId();
  const fieldId = id || `field-${generated.replace(/:/g, '')}`;
  return { fieldId, hintId: hint ? `${fieldId}-hint` : undefined };
}

export function Input({ label, hint, id, className = '', ...props }) {
  const { fieldId, hintId } = useFieldIds(id, hint);
  return (
    <div>
      {label && <label htmlFor={fieldId} className="label">{label}</label>}
      <input
        id={fieldId}
        className={`input ${className}`}
        aria-describedby={props['aria-describedby'] || hintId}
        {...props}
      />
      {hint && <p id={hintId} className="text-xs text-slate-400 mt-1.5 leading-relaxed">{hint}</p>}
    </div>
  );
}

export function Textarea({ label, hint, id, className = '', ...props }) {
  const { fieldId, hintId } = useFieldIds(id, hint);
  return (
    <div>
      {label && <label htmlFor={fieldId} className="label">{label}</label>}
      <textarea
        id={fieldId}
        className={`textarea ${className}`}
        aria-describedby={props['aria-describedby'] || hintId}
        {...props}
      />
      {hint && <p id={hintId} className="text-xs text-slate-400 mt-1.5 leading-relaxed">{hint}</p>}
    </div>
  );
}

export function Select({ label, hint, id, className = '', children, ...props }) {
  const { fieldId, hintId } = useFieldIds(id, hint);
  return (
    <div>
      {label && <label htmlFor={fieldId} className="label">{label}</label>}
      <select
        id={fieldId}
        className={`select ${className}`}
        aria-describedby={props['aria-describedby'] || hintId}
        {...props}
      >
        {children}
      </select>
      {hint && <p id={hintId} className="text-xs text-slate-400 mt-1.5 leading-relaxed">{hint}</p>}
    </div>
  );
}
