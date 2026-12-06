// Convierte errores técnicos (navegador, PostgREST, PostgreSQL, Auth) en
// mensajes en español que digan qué pasó y qué hacer. Los mensajes que ya
// escribimos en español en la base de datos se respetan tal cual.

export const NETWORK_MESSAGE = 'No pudimos conectar con el servidor. Revisa tu internet e intenta de nuevo. Si ya lo habías enviado, confirma en la lista antes de repetirlo.'
export const SESSION_MESSAGE = 'Tu sesión venció. Cierra sesión y vuelve a entrar para continuar.'

const BY_CODE = {
  22003: 'Un monto o cantidad es demasiado grande. Revisa las cifras e intenta de nuevo.',
  '22P02': 'Hay un dato con un formato que no es válido. Revisa los números y fechas.',
  22007: 'La fecha no es válida. Revísala e intenta de nuevo.',
  22008: 'La fecha no es válida. Revísala e intenta de nuevo.',
  23502: 'Falta completar un dato obligatorio.',
  23503: 'Este registro está relacionado con otros datos y no se puede cambiar de esta forma.',
  23505: 'Ese registro ya existe.',
  23514: 'Algún dato no es válido. Revisa montos, cantidades y fechas.',
  42501: 'No tienes permiso para hacer esto. Si crees que es un error, cierra sesión y vuelve a entrar.',
  PGRST301: SESSION_MESSAGE,
  PGRST303: SESSION_MESSAGE,
}

const PATTERNS = [
  [/failed to fetch|networkerror|network request failed|load failed|fetch failed|err_internet|err_network|aborterror|timed? ?out|the operation was aborted/i, NETWORK_MESSAGE],
  [/jwt expired|invalid refresh token|refresh token not found|session.*(expired|missing)|auth session missing/i, SESSION_MESSAGE],
  [/numeric field overflow|out of range/i, BY_CODE[22003]],
  [/invalid input syntax/i, BY_CODE['22P02']],
  [/duplicate key/i, BY_CODE[23505]],
  [/violates foreign key/i, BY_CODE[23503]],
  [/violates check constraint/i, BY_CODE[23514]],
  [/violates not-null/i, BY_CODE[23502]],
  [/row-level security|permission denied/i, BY_CODE[42501]],
  [/too many requests|rate limit/i, 'Se hicieron demasiados intentos. Espera un momento y vuelve a probar.'],
]

// Palabras que delatan un mensaje técnico en inglés que no conviene mostrar.
const ENGLISH_TECHNICAL = /\b(the|of|is|not|could|cannot|failed|error|function|column|relation|schema|does|exist|unexpected|invalid|undefined|null|status|request|response|typeerror|syntax|rows?|returned|object|json|requested)\b/i
const SPANISH_HINT = /[áéíóúñ¿¡]|\b(no|el|la|los|las|de|que|para|debe|puede|una?|ya|está|existe)\b/i

export function friendlyErrorMessage(error, fallback = 'No pudimos completar la acción. Intenta de nuevo.') {
  if (!error) return fallback
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return NETWORK_MESSAGE
  const raw = String(typeof error === 'string' ? error : error.message ?? '').trim()
  const code = typeof error === 'object' ? String(error.code ?? '') : ''

  for (const [pattern, message] of PATTERNS) {
    if (pattern.test(raw)) return message
  }
  // Mensajes propios en español (validaciones de la base o de la app).
  const isSpanish = /[áéíóúñ¿¡]/.test(raw) || (SPANISH_HINT.test(raw) && !ENGLISH_TECHNICAL.test(raw))
  if (raw && isSpanish) return raw
  if (BY_CODE[code]) return BY_CODE[code]
  if (!raw || ENGLISH_TECHNICAL.test(raw) || error instanceof TypeError) return fallback
  return raw
}
