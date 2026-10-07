export default function EmptyState({ icon, title = 'Nothing here yet', message, action }) {
  return (
    <div className="empty flex flex-col items-center gap-2">
      {icon && <div className="w-12 h-12 rounded-full bg-gray-100 text-gray-400 flex items-center justify-center">{icon}</div>}
      <p className="font-medium text-gray-500">{title}</p>
      {message && <p className="text-xs">{message}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}
