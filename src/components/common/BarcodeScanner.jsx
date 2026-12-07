import { useEffect, useRef, useState } from 'react'
import { ScanBarcode, X } from 'lucide-react'

const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf', 'qr_code']

export const cameraScanSupported = () => typeof window !== 'undefined' && 'BarcodeDetector' in window && Boolean(navigator.mediaDevices?.getUserMedia)

export function normalizeBarcode(value) {
  return String(value ?? '').trim().replace(/\s+/g, '')
}

// Botón que abre la lectura de códigos de barras: con la cámara cuando el
// navegador lo permite (BarcodeDetector) y siempre con un campo donde se
// escribe o donde un lector USB/Bluetooth "teclea" el código y Enter.
export default function BarcodeScanButton({ onCode, label = 'Escanear código', compact = false }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-label={label} title={label}
        className={`summary-card inline-flex shrink-0 items-center justify-center gap-1.5 rounded-2xl bg-cs-surface font-bold text-cs-ink ring-1 ring-cs-line-strong/60 hover:ring-cs-accent ${compact ? 'size-12' : 'min-h-12 px-4 text-sm'}`}>
        <ScanBarcode aria-hidden="true" size={19} />{!compact && <span>Escanear</span>}
      </button>
      {open && <ScannerDialog onClose={() => setOpen(false)} onCode={(code) => { onCode(code); setOpen(false) }} title={label} />}
    </>
  )
}

function ScannerDialog({ onClose, onCode, title }) {
  const videoRef = useRef(null)
  const onCodeRef = useRef(onCode)
  useEffect(() => { onCodeRef.current = onCode })
  const [manual, setManual] = useState('')
  const [cameraState, setCameraState] = useState(cameraScanSupported() ? 'starting' : 'unsupported')

  useEffect(() => {
    if (!cameraScanSupported()) return undefined
    let stream
    let timer
    let stopped = false
    async function start() {
      try {
        const supported = await window.BarcodeDetector.getSupportedFormats?.() ?? FORMATS
        const detector = new window.BarcodeDetector({ formats: FORMATS.filter((format) => supported.includes(format)) })
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false })
        if (stopped) return
        const video = videoRef.current
        video.srcObject = stream
        await video.play()
        setCameraState('ready')
        const tick = async () => {
          if (stopped) return
          try {
            const [found] = await detector.detect(video)
            const code = normalizeBarcode(found?.rawValue)
            if (code) { navigator.vibrate?.(60); onCodeRef.current(code); return }
          } catch { /* cuadro sin imagen todavía */ }
          timer = setTimeout(tick, 250)
        }
        tick()
      } catch {
        if (!stopped) setCameraState('blocked')
      }
    }
    start()
    return () => { stopped = true; clearTimeout(timer); stream?.getTracks().forEach((track) => track.stop()) }
  }, [])

  useEffect(() => {
    const onKey = (event) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  function submit(event) {
    event.preventDefault()
    event.stopPropagation()
    const code = normalizeBarcode(manual)
    if (code) onCode(code)
  }

  return (
    <div role="dialog" aria-modal="true" aria-label={title} className="fixed inset-0 z-[80] flex items-end justify-center bg-[#00081880] p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:items-center">
      <div className="w-full max-w-md rounded-3xl bg-cs-surface p-4 text-cs-ink shadow-2xl">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-[17px] font-extrabold">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Cerrar" className="grid size-11 place-items-center rounded-full hover:bg-cs-sunken"><X aria-hidden="true" size={20} /></button>
        </div>
        {cameraState !== 'unsupported' && (
          <div className="relative mb-3 aspect-[4/3] overflow-hidden rounded-2xl bg-[#0b1b3a]">
            <video ref={videoRef} muted playsInline className="size-full object-cover" />
            <span aria-hidden="true" className="pointer-events-none absolute inset-x-8 top-1/2 h-0.5 -translate-y-1/2 bg-[#5fd0c9]/80" />
            {cameraState !== 'ready' && <p className="absolute inset-0 grid place-items-center p-4 text-center text-sm font-semibold text-white">{cameraState === 'blocked' ? 'No pudimos usar la cámara. Revisa el permiso o escribe el código abajo.' : 'Abriendo la cámara…'}</p>}
          </div>
        )}
        <form onSubmit={submit} className="flex gap-2">
          <label className="min-w-0 flex-1">
            <span className="sr-only">Código de barras</span>
            <input autoFocus={cameraState === 'unsupported'} inputMode="numeric" autoComplete="off" value={manual} onChange={(event) => setManual(event.target.value)} placeholder="Escribe o usa tu lector" className="auth-input" />
          </label>
          <button type="submit" className="auth-primary min-h-12 shrink-0 rounded-2xl bg-cs-accent px-4 text-[15px] font-extrabold text-white hover:bg-cs-accent-hover">Usar</button>
        </form>
        {cameraState === 'unsupported' && <p className="mt-2 text-[13px] text-cs-muted">Este navegador no lee códigos con la cámara. Escríbelo o usa un lector de códigos.</p>}
      </div>
    </div>
  )
}
