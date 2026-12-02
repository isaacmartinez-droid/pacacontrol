import { ArrowLeft, LogIn } from 'lucide-react'
import { Link } from 'react-router-dom'
import LegalDocument from '../components/legal/LegalDocument'
import { useAuth } from '../context/AuthContext'

function LegalPage() {
  const { user } = useAuth()
  const backTo = user ? '/mas' : '/acceder'

  return (
    <main className="min-h-dvh bg-cs-canvas px-4 py-5 text-cs-ink sm:px-6 lg:px-8">
      <div className="mx-auto max-w-3xl">
        <Link to={backTo} className="summary-card mb-4 inline-flex min-h-11 items-center gap-2 rounded-2xl bg-cs-surface px-4 text-sm font-bold text-cs-ink shadow-cs-card hover:bg-cs-sunken">
          {user ? <ArrowLeft aria-hidden="true" size={18} /> : <LogIn aria-hidden="true" size={18} />}
          {user ? 'Volver a Más' : 'Volver al acceso'}
        </Link>
        <LegalDocument />
      </div>
    </main>
  )
}

export default LegalPage
