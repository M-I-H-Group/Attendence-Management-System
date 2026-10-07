import { useId } from 'react';

function useFieldIds(id, hint, error) {
  const generated = useId();
  const fieldId = id || `field-${generated.replace(/:/g, '')}`;
  return {
    fieldId,
    hintId: hint ? `${fieldId}-hint` : undefined,
    errorId: error ? `${fieldId}-error` : undefined,
  };
}

function describedBy(explicit, hintId, errorId) {
  return [explicit, hintId, errorId].filter(Boolean).join(' ') || undefined;
}

export function Input({ label, hint, error, id, className = '', wrapperClassName = '', ...props }) {
  const { fieldId, hintId, errorId } = useFieldIds(id, hint, error);
  return (
    <div className={wrapperClassName}>
      {label && <label htmlFor={fieldId} className="label">{label}</label>}
      <input
        id={fieldId}
        className={`input ${error ? 'border-red-400 focus:border-red-500' : ''} ${className}`}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(props['aria-describedby'], hintId, errorId)}
        {...props}
      />
      {hint && !error && <p id={hintId} className="mt-1.5 text-xs leading-5 text-slate-500">{hint}</p>}
      {error && <p id={errorId} className="mt-1.5 text-xs font-medium text-red-600">{error}</p>}
    </div>
  );
}

export function Textarea({ label, hint, error, id, className = '', wrapperClassName = '', ...props }) {
  const { fieldId, hintId, errorId } = useFieldIds(id, hint, error);
  return (
    <div className={wrapperClassName}>
      {label && <label htmlFor={fieldId} className="label">{label}</label>}
      <textarea
        id={fieldId}
        className={`textarea ${error ? 'border-red-400 focus:border-red-500' : ''} ${className}`}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(props['aria-describedby'], hintId, errorId)}
        {...props}
      />
      {hint && !error && <p id={hintId} className="mt-1.5 text-xs leading-5 text-slate-500">{hint}</p>}
      {error && <p id={errorId} className="mt-1.5 text-xs font-medium text-red-600">{error}</p>}
    </div>
  );
}

export function Select({ label, hint, error, id, className = '', wrapperClassName = '', children, ...props }) {
  const { fieldId, hintId, errorId } = useFieldIds(id, hint, error);
  return (
    <div className={wrapperClassName}>
      {label && <label htmlFor={fieldId} className="label">{label}</label>}
      <select
        id={fieldId}
        className={`select ${error ? 'border-red-400 focus:border-red-500' : ''} ${className}`}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(props['aria-describedby'], hintId, errorId)}
        {...props}
      >
        {children}
      </select>
      {hint && !error && <p id={hintId} className="mt-1.5 text-xs leading-5 text-slate-500">{hint}</p>}
      {error && <p id={errorId} className="mt-1.5 text-xs font-medium text-red-600">{error}</p>}
    </div>
  );
}
