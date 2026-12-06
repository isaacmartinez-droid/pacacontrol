import { createClient } from 'npm:@supabase/supabase-js@2'
import {
  activationCorsHeaders,
  isValidInvitationToken,
  normalizeInvitationToken,
  sha256Hex,
  validateActivationPassword,
} from '../_shared/accountActivation.js'

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8' }
// Además de activar invitaciones, esta función atiende los enlaces de nueva
// contraseña: comparten el mismo modelo de secreto de un solo uso y orígenes.
const ACTIONS = ['preview', 'activate', 'reset-preview', 'reset']
const RESET_UNAVAILABLE = 'El enlace venció, fue reemplazado por uno nuevo o ya se utilizó.'

Deno.serve(async (request) => {
  const cors = corsHeaders(request)
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: cors ? 204 : 403, headers: cors || undefined })
  }
  if (request.method !== 'POST' || !cors) return json({ error: 'Solicitud no permitida.' }, 403, cors)

  let isReset = false
  try {
    const body = await request.json()
    const action = ACTIONS.includes(body?.action) ? body.action as string : ''
    isReset = action.startsWith('reset')
    const token = normalizeInvitationToken(body?.token)
    if (!action || !isValidInvitationToken(token)) {
      return json({ error: isReset ? 'El enlace no es válido.' : 'La invitación no es válida.' }, 400, cors)
    }

    const supabaseUrl = requiredEnv('SUPABASE_URL')
    const serviceRoleKey = requiredEnv('SUPABASE_SERVICE_ROLE_KEY')
    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    })
    const digest = await sha256Hex(token)

    if (action === 'reset-preview') {
      const { data, error } = await admin.rpc('preview_password_reset', { p_code_digest: digest })
      if (error) throw error
      const link = data?.[0]
      if (!link) return json({ error: RESET_UNAVAILABLE }, 404, cors)
      return json({ link }, 200, cors)
    }

    if (action === 'reset') {
      const password = String(body?.password ?? '')
      if (!validateActivationPassword(password)) {
        return json({ error: 'La contraseña debe tener entre 10 y 128 caracteres.' }, 400, cors)
      }
      const attemptId = crypto.randomUUID()
      const { data: claimed, error: claimError } = await admin.rpc('claim_password_reset', {
        p_code_digest: digest,
        p_attempt_id: attemptId,
      })
      if (claimError) throw claimError
      const link = claimed?.[0]
      if (!link) return json({ error: RESET_UNAVAILABLE }, 409, cors)

      const { error: updateError } = await admin.auth.admin.updateUserById(link.user_id, { password })
      if (updateError) {
        try {
          await admin.rpc('release_password_reset', { p_attempt_id: attemptId })
        } catch { /* Quedará disponible otra vez después de 15 minutos. */ }
        throw updateError
      }
      // La contraseña ya cambió: si falla el cierre, no se libera el enlace
      // para no permitir un segundo uso inmediato.
      const { error: completeError } = await admin.rpc('complete_password_reset', { p_attempt_id: attemptId })
      if (completeError) console.error('complete_password_reset', completeError.message)
      return json({ reset: true, username: link.username }, 200, cors)
    }

    if (action === 'preview') {
      const { data, error } = await admin.rpc('preview_account_invitation', { p_code_digest: digest })
      if (error) throw error
      const invitation = data?.[0]
      if (!invitation) return json({ error: 'La invitación venció, fue revocada o ya se utilizó.' }, 404, cors)
      return json({ invitation }, 200, cors)
    }

    const password = String(body?.password ?? '')
    if (body?.acceptedLegal !== true) return json({ error: 'Debes aceptar los términos y la política de privacidad.' }, 400, cors)
    if (!validateActivationPassword(password)) {
      return json({ error: 'La contraseña debe tener entre 10 y 128 caracteres.' }, 400, cors)
    }

    const attemptId = crypto.randomUUID()
    const { data: claimed, error: claimError } = await admin.rpc('claim_account_invitation', {
      p_code_digest: digest,
      p_attempt_id: attemptId,
    })
    if (claimError) throw claimError
    const invitation = claimed?.[0]
    if (!invitation) return json({ error: 'La invitación venció, fue revocada o ya se utilizó.' }, 409, cors)

    let userId = ''
    try {
      const hostname = new URL(supabaseUrl).hostname
      const email = `${invitation.username}@${hostname}`
      const { data: created, error: createError } = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: {
          display_name: invitation.owner_name,
          owner_name: invitation.owner_name,
          legal_terms_version: invitation.legal_terms_version,
          privacy_version: invitation.privacy_version,
        },
      })
      if (createError) throw createError
      userId = created.user.id

      const { data: completed, error: completeError } = await admin.rpc('complete_account_invitation_activation', {
        p_attempt_id: attemptId,
        p_user_id: userId,
      })
      if (completeError || completed !== true) throw completeError || new Error('No se pudo completar la activación.')

      return json({
        activated: true,
        username: invitation.username,
        ownerName: invitation.owner_name,
      }, 200, cors)
    } catch (error) {
      try {
        if (userId) await admin.auth.admin.deleteUser(userId)
      } catch { /* La compensación continuará liberando la invitación. */ }
      try {
        await admin.rpc('release_account_invitation', { p_attempt_id: attemptId })
      } catch { /* Se podrá liberar manualmente desde el panel. */ }
      throw error
    }
  } catch (error) {
    const message = safeErrorMessage(error, isReset)
    return json({ error: message }, 500, cors)
  }
})

function corsHeaders(request: Request) {
  const origin = request.headers.get('origin')
  return activationCorsHeaders(origin, Deno.env.get('ALLOWED_ACTIVATION_ORIGINS'))
}

function requiredEnv(name: string) {
  const value = Deno.env.get(name)
  if (!value) throw new Error(`Falta configurar ${name}.`)
  return value
}

function safeErrorMessage(error: unknown, isReset = false) {
  const raw = String((error as { message?: string })?.message ?? '')
  if (isReset) {
    // Solo errores de Auth sobre la contraseña; no nombres de RPC como *_password_reset.
    if (/weak|password should|password is|same_password|different from the old/i.test(raw)) {
      return 'La contraseña no cumple los requisitos de seguridad o es igual a la anterior.'
    }
    return 'No pudimos guardar la nueva contraseña. Intenta de nuevo o pide otro enlace.'
  }
  if (/already|registered|exists|duplicate/i.test(raw)) return 'Ese usuario ya tiene una cuenta o una activación previa.'
  if (/password/i.test(raw)) return 'La contraseña no cumple los requisitos de seguridad.'
  return 'No pudimos activar la cuenta. Intenta de nuevo o solicita otra invitación.'
}

function json(body: unknown, status: number, cors: Record<string, string> | null) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...JSON_HEADERS, ...(cors || {}) },
  })
}
