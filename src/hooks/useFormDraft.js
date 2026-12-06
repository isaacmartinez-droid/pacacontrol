import { useEffect, useRef, useState } from 'react'
import { useAuth } from '../context/AuthContext'
import { readDraft, removeDraft, writeDraft } from '../lib/formDrafts'

// Lee el borrador una sola vez, al abrir la pantalla.
export function useSavedDraft(name, isValid) {
  const { user } = useAuth()
  const [draft] = useState(() => readDraft(user?.id, name, isValid))
  return draft
}

// Guarda el formulario mientras se escribe. `paused` evita guardar durante el
// envío y después de completarlo.
export function useFormDraft(name, savedDraft, { form, hasContent, paused }) {
  const { user } = useAuth()
  const userId = user?.id
  const submittedAt = useRef(savedDraft?.submittedAt ?? 0)
  const [notice, setNotice] = useState(savedDraft ? (savedDraft.submittedAt ? 'uncertain' : 'restored') : '')

  useEffect(() => {
    if (paused) return
    if (hasContent) writeDraft(userId, name, { form, submittedAt: submittedAt.current })
    else removeDraft(userId, name)
  }, [userId, name, form, hasContent, paused])

  return {
    notice,
    // Antes de enviar: si la app se cierra ahora, pudo haberse guardado.
    markSubmitted() {
      submittedAt.current = Date.now()
      writeDraft(userId, name, { form, submittedAt: submittedAt.current })
    },
    // Con código, el servidor rechazó los datos y no guardó nada. Sin código
    // (por ejemplo, sin red) no se sabe.
    markFailed(error) {
      if (error?.code) submittedAt.current = 0
      setNotice(error?.code ? '' : 'uncertain')
    },
    clear() {
      submittedAt.current = 0
      setNotice('')
      removeDraft(userId, name)
    },
  }
}
