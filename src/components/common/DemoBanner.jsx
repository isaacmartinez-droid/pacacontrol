import { MessageCircle } from 'lucide-react'
import { whatsappUrl } from '../../utils/support'

// Aviso fijo y discreto de la demo pública.
function DemoBanner() {
  return (
    <div role="note" className="sticky top-0 z-50 flex items-center justify-center gap-x-3 gap-y-1 bg-cs-panel px-4 py-2 pt-[max(0.5rem,env(safe-area-inset-top))] text-center text-[13px] font-semibold leading-5 text-white max-sm:flex-wrap">
      <span>Estás en una demostración. Los cambios se borran cada noche.</span>
      <a href={whatsappUrl('Hola, vi la demo y quiero ControlShop para mi negocio.')} target="_blank" rel="noreferrer" className="inline-flex min-h-8 items-center gap-1.5 rounded-full bg-white/12 px-3 font-bold text-white hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white">
        <MessageCircle aria-hidden="true" size={15} />Quiero ControlShop
      </a>
    </div>
  )
}

export default DemoBanner
