export default function FieldError({ children }) {
  return children ? <span className="mt-2 block text-sm font-semibold text-red-700">{children}</span> : null
}
