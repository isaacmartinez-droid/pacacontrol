export default function FieldError({ children }) {
  return children ? <span className="mt-2 block text-[13px] font-semibold text-cs-danger">{children}</span> : null
}
