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
  // Petición sin confirmar, para repetirla igual.
  const request = useRef(savedDraft?.submittedAt ? savedDraft.request : undefined)
  const [notice, setNotice] = useState(savedDraft ? (savedDraft.submittedAt ? 'uncertain' : 'restored') : '')

  useEffect(() => {
    if (paused) return
    if (hasContent) writeDraft(userId, name, { form, submittedAt: submittedAt.current, request: request.current })
    else removeDraft(userId, name)
  }, [userId, name, form, hasContent, paused])

  return {
    notice,
    getPendingRequest: () => request.current,
    // Antes de enviar: si la app se cierra ahora, pudo haberse guardado.
    markSubmitted(nextRequest) {
      request.current = nextRequest
      submittedAt.current = Date.now()
      writeDraft(userId, name, { form, submittedAt: submittedAt.current, request: request.current })
    },
    // wasRejected: el servidor no guardó nada. Si no, no se sabe.
    markFailed(wasRejected) {
      if (wasRejected) {
        submittedAt.current = 0
        request.current = undefined
      }
      setNotice(wasRejected ? '' : 'uncertain')
    },
    clear() {
      submittedAt.current = 0
      request.current = undefined
      setNotice('')
      removeDraft(userId, name)
    },
  }
}
