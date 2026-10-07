export default function Card({ title, subtitle, actions, className = '', bodyClassName = '', children }) {
  return (
    <div className={`card ${className}`}>
      {(title || actions) && (
        <div className="card-header">
          <div>
            {title && <h3 className="card-title">{title}</h3>}
            {subtitle && <p className="card-subtitle">{subtitle}</p>}
          </div>
          {actions && <div className="flex items-center gap-2">{actions}</div>}
        </div>
      )}
      <div className={title || actions ? bodyClassName || 'card-body' : bodyClassName || 'p-5'}>{children}</div>
    </div>
  );
}
