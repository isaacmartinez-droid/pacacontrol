import { CalendarDays, ChevronRight, PackageOpen } from 'lucide-react'
import { Link } from 'react-router-dom'
import {
  getAvailablePieces,
  getSoldPercentage,
  getTotalInvestment,
} from '../../utils/calculations'
import { formatCurrency } from '../../utils/currency'
import { formatShortDate } from '../../utils/dates'
import { calculateBaleFinancials } from '../../utils/baleFinancials'
import { usePacaData } from '../../context/PacaDataContext'
import { getBusinessTerms } from '../../utils/businessProfile'

function ActiveBaleCard({ bale }) {
  const { data } = usePacaData()
  const terms = getBusinessTerms(data.businessProfile)
  const availablePieces = getAvailablePieces(bale)
  const soldPercentage = Math.round(getSoldPercentage(bale))
  const financials = calculateBaleFinancials(bale)

  return (
    <article className="overflow-hidden rounded-3xl bg-cs-surface text-cs-ink shadow-cs-card">
      <div className="flex items-start justify-between gap-4 border-b border-cs-line p-4 sm:p-5">
        <div className="flex min-w-0 items-center gap-3">
          <div className="grid size-11 shrink-0 place-items-center rounded-2xl bg-cs-accent-soft text-cs-on-accent-soft">
            <PackageOpen aria-hidden="true" size={22} />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-[17px] font-extrabold tracking-tight">{bale.code}</h3>
              <span className="rounded-full bg-cs-success-soft px-2.5 py-0.5 text-xs font-bold text-cs-success">
                {bale.status}
              </span>
            </div>
            <p className="mt-1 flex items-center gap-1.5 text-[13px] text-cs-muted">
              <CalendarDays aria-hidden="true" size={13} />
              Registro: {formatShortDate(bale.purchaseDate)}
            </p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-px bg-cs-line">
        <div className="bg-cs-surface px-4 py-4 sm:px-5">
          <p className="text-[13px] font-semibold text-cs-muted">Inversión total</p>
          <p className="mt-1 text-lg font-extrabold tabular-nums">
            {formatCurrency(getTotalInvestment(bale))}
          </p>
        </div>
        <div className="bg-cs-surface px-4 py-4 sm:px-5">
          <p className="text-[13px] font-semibold text-cs-muted">Cobrado de {terms.inventoryUnitPluralLower}</p>
          <p className="mt-1 text-lg font-extrabold tabular-nums text-cs-success">
            {formatCurrency(financials.collected)}
          </p>
        </div>
      </div>

      <div className="p-4 sm:p-5">
        <div className="mb-5 rounded-2xl bg-cs-panel p-4 text-white">
          <p className="text-[13px] font-semibold text-cs-on-panel-muted">Me falta recuperar</p>
          <p className="mt-1 text-2xl font-extrabold tabular-nums">{formatCurrency(financials.investmentRemaining)}</p>
          <p className="mt-1 text-[13px] text-cs-on-panel-muted">Ventas: {formatCurrency(financials.revenue)} · por cobrar: {formatCurrency(financials.pending)}</p>
        </div>
        <div className="bale-piece-grid grid gap-2 text-center">
          <PieceCount label="Recibidas" value={bale.receivedPieces} />
          <PieceCount label="Vendidas" value={bale.soldPieces} />
          <PieceCount label="Disponibles" value={availablePieces} />
          <PieceCount label="Dañadas" value={bale.damagedPieces} warning />
        </div>

        <div className="mt-5">
          <div className="mb-2 flex items-center justify-between gap-3 text-xs">
            <span className="font-semibold text-cs-muted">Progreso de venta</span>
            <span className="font-extrabold text-cs-accent">{soldPercentage}% vendido</span>
          </div>
          <progress
            className="bale-progress block"
            value={soldPercentage}
            max="100"
            aria-label={`${soldPercentage}% vendido de ${terms.purchaseSingularLower}`}
          />
        </div>

        <Link
          to={`/pacas?paca=${bale.id}`}
          className="summary-card mt-5 flex min-h-12 items-center justify-center gap-1 rounded-2xl bg-cs-accent-soft text-[15px] font-bold text-cs-on-accent-soft transition hover:bg-[#c8ebe9] active:scale-[0.98]"
        >
          Ver detalles
          <ChevronRight aria-hidden="true" size={17} />
        </Link>
      </div>
    </article>
  )
}

function PieceCount({ label, value, warning = false }) {
  return (
    <div>
      <p className={`text-lg font-extrabold tabular-nums ${warning ? 'text-amber-800' : 'text-cs-ink'}`}>
        {value}
      </p>
      <p className="mt-0.5 text-xs font-medium leading-tight text-cs-muted">{label}</p>
    </div>
  )
}

export default ActiveBaleCard
