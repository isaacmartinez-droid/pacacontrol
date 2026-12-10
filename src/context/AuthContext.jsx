import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { getSupabaseClient, isAdminPortal, isSupabaseConfigured } from '../lib/supabaseClient'
import { disableDevicePush, readPushBinding } from '../lib/devicePush'
import { getApi, isApiConfigured } from '../lib/api'
import { acceptLegal, fetchAccount } from '../lib/apiResources'
import { clearDrafts } from '../lib/formDrafts'
import { isAdminSessionStale } from '../utils/adminSession'
import { LEGAL_TERMS_VERSION, PRIVACY_VERSION } from '../legal/legalContent'
import { friendlyErrorMessage } from '../utils/errorMessages'
import { demoCredentials, isDemoMode } from '../lib/demoMode'

const AuthContext = createContext(null)
const IDLE_TIMEOUT_MS = 30 * 60 * 1000
// Registro público cerrado hasta implementar invitaciones validadas en servidor.
// Ninguna variable VITE_ debe actuar como secreto o autorización de registro.
const PUBLIC_SIGNUP_ENABLED = false
const PROFILE_COLUMNS = 'id, display_name, access_status, service_plan, account_role, legal_terms_version, terms_accepted_at, privacy_version, privacy_accepted_at'
const LEGACY_PROFILE_COLUMNS = 'id, display_name, access_status, service_plan, legal_terms_version, terms_accepted_at, privacy_version, privacy_accepted_at'

const ADMIN_LAST_ACTIVITY_KEY = 'controlshop:admin:last-activity'

function readAdminLastActivity() {
  try { return Number(window.sessionStorage.getItem(ADMIN_LAST_ACTIVITY_KEY)) || null } catch { return null }
}

function writeAdminLastActivity(timestamp) {
  try { window.sessionStorage.setItem(ADMIN_LAST_ACTIVITY_KEY, String(timestamp)) } catch { /* sin almacenamiento */ }
}

function clearAdminLastActivity() {
  try { window.sessionStorage.removeItem(ADMIN_LAST_ACTIVITY_KEY) } catch { /* sin almacenamiento */ }
}

function usernameToEmail(username) {
  // Supabase Auth necesita una identidad con formato de email para usar
  // contraseñas. Reutilizamos el host real del proyecto como identificador
  // interno para que Supabase lo acepte sin pedirle un correo al usuario.
  const projectHostname = new URL(import.meta.env.VITE_SUPABASE_URL).hostname
  return `${username.trim().toLowerCase()}@${projectHostname}`
}

async function fetchProfile(userId) {
  if (isApiConfigured) {
    try {
      return { data: await fetchAccount(await getApi()), error: null }
    } catch (error) {
      return error.status === 404 ? { data: null, error: null } : { data: null, error }
    }
  }
  const client = getSupabaseClient()
  const withRole = await client
    .from('profiles')
    .select(PROFILE_COLUMNS)
    .eq('id', userId)
    .maybeSingle()

  if (!withRole.error) return withRole

  const message = withRole.error.message ?? ''
  if (withRole.error.code !== 'PGRST204' && !message.includes('account_role')) return withRole

  return client
    .from('profiles')
    .select(LEGACY_PROFILE_COLUMNS)
    .eq('id', userId)
    .maybeSingle()
}

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null)
  const [isLoading, setIsLoading] = useState(isSupabaseConfigured)
  const [profile, setProfile] = useState(null)
  const [commercialNotices, setCommercialNotices] = useState([])
  const [isProfileLoading, setIsProfileLoading] = useState(false)
  const [profileError, setProfileError] = useState('')
  const inactivityTimerRef = useRef(null)
  const verifiedUserId = useRef(null)

  useEffect(() => { verifiedUserId.current = profile?.id ?? null }, [profile])

  const loadProfile = useCallback(async (userId) => {
    if (!userId) {
      setProfile(null)
      setProfileError('')
      setIsProfileLoading(false)
      return
    }

    setIsProfileLoading(true)
    setProfileError('')

    const { data, error } = await fetchProfile(userId)

    if (error) {
      setProfile(null)
      setProfileError(friendlyErrorMessage(error, 'No pudimos cargar tu cuenta. Intenta de nuevo.'))
    } else if (!data) {
      setProfile(null)
      setProfileError('No encontramos el perfil de esta cuenta. Pide al administrador que revise el acceso.')
    } else {
      setProfile(data)
      setProfileError('')
    }

    setIsProfileLoading(false)
  }, [])

  useEffect(() => {
    if (!isSupabaseConfigured) {
      setIsLoading(false)
      return undefined
    }

    const client = getSupabaseClient()

    // En la demo pública no hay pantalla de entrada: si no hay sesión, se entra sola.
    const enterDemo = () => client.auth.signInWithPassword({
      email: usernameToEmail(demoCredentials.username), password: demoCredentials.password,
    }).catch(() => {}).finally(() => setIsLoading(false))

    client.auth.getSession().then(({ data, error }) => {
      if (!error) setSession(data.session)
      if (isDemoMode && !data?.session) return enterDemo()
      setIsLoading(false)
    })

    const {
      data: { subscription },
    } = client.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession)
      if (isDemoMode && _event === 'SIGNED_OUT') {
        setIsLoading(true)
        enterDemo()
        return
      }
      setIsLoading(false)
      if (_event === 'SIGNED_OUT' && isAdminPortal) clearAdminLastActivity()
      const binding = readPushBinding()
      if (_event === 'SIGNED_OUT' || (nextSession?.user && binding?.ownerId && binding.ownerId !== nextSession.user.id)) {
        disableDevicePush().catch(() => {})
      }
    })

    return () => subscription.unsubscribe()
  }, [])

  useEffect(() => {
    if (!session || !isSupabaseConfigured || isDemoMode) return undefined

    const client = getSupabaseClient()
    const expireSession = async () => {
      window.clearTimeout(inactivityTimerRef.current)
      await disableDevicePush(client).catch(() => {})
      await client.auth.signOut()
    }
    // En el portal administrativo la última actividad se guarda en la pestaña.
    // Así la sesión caduca aunque el equipo se suspenda o la página se recargue.
    if (isAdminPortal && isAdminSessionStale(readAdminLastActivity(), Date.now(), IDLE_TIMEOUT_MS)) {
      expireSession()
      return undefined
    }
    const resetInactivityTimer = () => {
      if (isAdminPortal) writeAdminLastActivity(Date.now())
      window.clearTimeout(inactivityTimerRef.current)
      inactivityTimerRef.current = window.setTimeout(expireSession, IDLE_TIMEOUT_MS)
    }
    const checkOnReturn = () => {
      if (document.visibilityState !== 'visible' || !isAdminPortal) return
      if (isAdminSessionStale(readAdminLastActivity(), Date.now(), IDLE_TIMEOUT_MS)) expireSession()
    }
    const activityEvents = ['pointerdown', 'keydown', 'touchstart', 'scroll']

    activityEvents.forEach((eventName) => window.addEventListener(eventName, resetInactivityTimer, { passive: true }))
    document.addEventListener('visibilitychange', checkOnReturn)
    resetInactivityTimer()

    return () => {
      window.clearTimeout(inactivityTimerRef.current)
      activityEvents.forEach((eventName) => window.removeEventListener(eventName, resetInactivityTimer))
      document.removeEventListener('visibilitychange', checkOnReturn)
    }
  }, [session])

  useEffect(() => {
    if (!session?.user || !isSupabaseConfigured || isDemoMode) {
      setCommercialNotices([])
      return undefined
    }
    let cancelled = false
    // El más reciente primero: es el que describe la situación actual.
    getSupabaseClient().from('account_commercial_notices')
      .select('id, notice_type, due_at, created_at')
      .is('dismissed_at', null)
      .order('created_at', { ascending: false })
      .limit(20)
      .then(({ data }) => { if (!cancelled) setCommercialNotices(data ?? []) })
    return () => { cancelled = true }
  }, [session])

  useEffect(() => {
    if (!session?.user || !isSupabaseConfigured) {
      setProfile(null)
      setProfileError('')
      setIsProfileLoading(false)
      return undefined
    }

    // Supabase entrega otra sesión al renovar el token y cada vez que se vuelve
    // a la app. Si ya verificamos a este usuario, se comprueba en segundo plano:
    // mostrar "Verificando…" desmontaría la pantalla y borraría lo escrito.
    const isVerified = verifiedUserId.current === session.user.id
    let cancelled = false
    if (!isVerified) {
      setIsProfileLoading(true)
      setProfileError('')
    }

    fetchProfile(session.user.id)
      .then(({ data, error }) => {
        if (cancelled) return
        // Sin señal se conserva el perfil; la base sigue validando cada acción.
        if (error && isVerified) return
        if (error) {
          setProfile(null)
          setProfileError(friendlyErrorMessage(error, 'No pudimos cargar tu cuenta. Intenta de nuevo.'))
        } else if (!data) {
          setProfile(null)
          setProfileError('No encontramos el perfil de esta cuenta. Pide al administrador que revise el acceso.')
        } else {
          setProfile(data)
          setProfileError('')
        }
      })
      .finally(() => {
        if (!cancelled) setIsProfileLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [session])

  const value = useMemo(
    () => ({
      user: session?.user ?? null,
      session,
      profile,
      commercialNotices,
      dismissCommercialNotice: async (noticeId) => {
        setCommercialNotices((current) => current.filter((item) => item.id !== noticeId))
        await getSupabaseClient().rpc('dismiss_commercial_notice', { p_notice_id: noticeId })
      },
      isLoading,
      isProfileLoading,
      profileError,
      isConfigured: isSupabaseConfigured,
      isPublicSignupEnabled: PUBLIC_SIGNUP_ENABLED,
      requiresSignupAccessCode: false,
      hasAcceptedCurrentLegal: Boolean(
        profile?.id === session?.user?.id
          && profile?.terms_accepted_at
          && profile?.privacy_accepted_at
          && profile?.legal_terms_version === LEGAL_TERMS_VERSION
          && profile?.privacy_version === PRIVACY_VERSION,
      ),
      isAccessActive: Boolean(profile?.id === session?.user?.id && profile?.access_status === 'active'),
      isAdmin: Boolean(profile?.id === session?.user?.id && profile?.access_status === 'active' && (profile?.account_role === 'admin' || profile?.service_plan === 'internal')),
      async signIn({ username, password }) {
        const email = usernameToEmail(username)
        // Antes de autenticar: la sesión nueva no debe heredar la inactividad
        // de una sesión anterior de esta pestaña.
        if (isAdminPortal) writeAdminLastActivity(Date.now())
        const { error } = await getSupabaseClient().auth.signInWithPassword({ email, password })
        if (error) throw error
      },
      async signUp() {
        const error = new Error('El registro público está cerrado. Solicita tu cuenta al administrador.')
        error.code = 'signup_disabled'
        throw error
      },
      async acceptLegalTerms() {
        if (isApiConfigured) {
          const account = await acceptLegal(await getApi(), { termsVersion: LEGAL_TERMS_VERSION, privacyVersion: PRIVACY_VERSION })
          setProfile(account)
          return account
        }
        const { data, error } = await getSupabaseClient()
          .rpc('accept_legal_terms', {
            p_terms_version: LEGAL_TERMS_VERSION,
            p_privacy_version: PRIVACY_VERSION,
          })
        if (error) throw error
        setProfile(data)
        return data
      },
      refreshProfile: () => loadProfile(session?.user?.id),
      isDemo: isDemoMode,
      async signOut() {
        if (isDemoMode) return
        await disableDevicePush(getSupabaseClient()).catch(() => {})
        const { error } = await getSupabaseClient().auth.signOut()
        if (error) throw error
        clearDrafts(session?.user?.id)
      },
    }),
    [commercialNotices, isLoading, isProfileLoading, loadProfile, profile, profileError, session],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const context = useContext(AuthContext)
  if (!context) throw new Error('useAuth debe usarse dentro de AuthProvider.')
  return context
}
