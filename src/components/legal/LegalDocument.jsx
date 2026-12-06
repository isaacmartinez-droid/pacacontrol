import { ShieldCheck } from 'lucide-react'
import { LEGAL_TERMS_VERSION, PRIVACY_VERSION, privacySections, termsSections } from '../../legal/legalContent'

function LegalDocument({ compact = false }) {
  return (
    <div className={compact ? 'space-y-4' : 'space-y-5'}>
      <section className="rounded-3xl bg-cs-panel p-5 text-white sm:p-6">
        <div className="flex items-start gap-4">
          <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-white text-cs-panel">
            <ShieldCheck aria-hidden="true" size={24} />
          </span>
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.06em] text-cs-on-panel-muted">Versión legal</p>
            <h1 className="mt-1 text-2xl font-extrabold tracking-tight">Términos y privacidad</h1>
            <p className="mt-2 text-[15px] leading-6 text-cs-on-panel-muted">
              Términos v{LEGAL_TERMS_VERSION} y privacidad v{PRIVACY_VERSION}. Este documento regula el uso del sistema, los datos que se guardan y las condiciones de acceso.
            </p>
          </div>
        </div>
      </section>

      <DocumentSection title="Términos de uso" sections={termsSections} />
      <DocumentSection title="Política de privacidad" sections={privacySections} />
    </div>
  )
}

function DocumentSection({ title, sections }) {
  return (
    <section className="rounded-3xl bg-cs-surface p-5 shadow-cs-card sm:p-6">
      <h2 className="text-xl font-extrabold text-cs-ink">{title}</h2>
      <div className="mt-4 space-y-5">
        {sections.map((section) => (
          <article key={section.title}>
            <h3 className="text-[15px] font-bold text-cs-ink">{section.title}</h3>
            <div className="mt-1.5 space-y-2">
              {section.body.map((paragraph) => (
                <p key={paragraph} className="text-[15px] leading-6 text-cs-muted">{paragraph}</p>
              ))}
            </div>
          </article>
        ))}
      </div>
    </section>
  )
}

export default LegalDocument
