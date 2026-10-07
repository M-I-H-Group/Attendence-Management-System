export function Input({ label, hint, className = '', ...props }) {
  return (
    <div>
      {label && <label className="label">{label}</label>}
      <input className={`input ${className}`} {...props} />
      {hint && <p className="text-xs text-gray-400 mt-1">{hint}</p>}
    </div>
  );
}

export function Textarea({ label, className = '', ...props }) {
  return (
    <div>
      {label && <label className="label">{label}</label>}
      <textarea className={`textarea ${className}`} {...props} />
    </div>
  );
}

export function Select({ label, className = '', children, ...props }) {
  return (
    <div>
      {label && <label className="label">{label}</label>}
      <select className={`select ${className}`} {...props}>
        {children}
      </select>
    </div>
  );
}
