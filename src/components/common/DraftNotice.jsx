import { Link } from 'react-router-dom'

// Avisa que se recuperó un borrador o que un envío quedó sin confirmar.
export default function DraftNotice({ notice, listPath, listLabel, onDiscard, onResend, disabled }) {
  if (!notice) return null
  const isUncertain = notice === 'uncertain'
  return (
    <div role="status" className={`mb-5 rounded-2xl p-4 text-sm ${isUncertain ? 'bg-amber-50 text-amber-900 ring-1 ring-amber-200' : 'bg-brand-100 text-brand-900'}`}>
      <p>{isUncertain ? onResend ? 'No pudimos confirmar si esto se guardó. Comprueba el envío: si ya se guardó, no se registrará dos veces.' : 'No pudimos confirmar si esto se guardó. Revisa la lista antes de registrarlo otra vez.' : 'Recuperamos lo que dejaste a medias.'}</p>
      <div className="mt-3 flex flex-wrap gap-3">
        {isUncertain && onResend && <button type="button" disabled={disabled} onClick={onResend} className="min-h-11 rounded-xl bg-brand-900 px-4 font-bold text-white disabled:opacity-60">Comprobar envío</button>}
        {isUncertain && <Link to={listPath} className="inline-flex min-h-11 items-center rounded-xl bg-white px-4 font-bold">{listLabel}</Link>}
        <button type="button" disabled={disabled} onClick={onDiscard} className="min-h-11 rounded-xl bg-white px-4 font-bold disabled:opacity-60">Empezar de nuevo</button>
      </div>
    </div>
  )
}
