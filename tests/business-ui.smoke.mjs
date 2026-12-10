import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { getBusinessDateKey } from '../src/utils/dashboardFinancials.js'
import { LEGAL_TERMS_VERSION, PRIVACY_VERSION } from '../src/legal/legalContent.js'

// Todo Supabase se simula: esta prueba nunca usa cuentas ni datos reales.
const origin = 'http://127.0.0.1:5179'
const owner = '11111111-1111-4111-8111-111111111111'
const today = getBusinessDateKey(new Date())
const soldAt = today + 'T18:00:00Z'
const bales = [
  { id: 'new-bale', code: 'PAC-0003', purchase_date: today, purchase_cost: 8550, received_pieces: 150, sold_pieces: 8, available_pieces: 142 },
  { id: 'old-bale', code: 'PAC-0002', purchase_date: '2026-08-01', purchase_cost: 7000, received_pieces: 100, sold_pieces: 3, available_pieces: 97 },
  { id: 'archived-bale', code: 'PAC-0001', purchase_date: '2026-07-01', purchase_cost: 4000, received_pieces: 100, sold_pieces: 100, available_pieces: 0, archived_at: '2026-08-01T12:00:00Z' },
].map((bale) => ({ owner_id: owner, damaged_pieces: 0, transport_cost: 0, other_expenses: 0, target_profit_amount: 4000, created_at: soldAt, ...bale }))
const customers = [{ id: 'customer-1', name: 'Clienta de prueba', phone: '8888-1234' }, { id: 'customer-2', name: 'Otro cliente' }]
const orders = [
  { id: 'sale-1', customer_id: 'customer-1', baleId: 'new-bale', quantity: 8, total: 800 },
  { id: 'sale-2', customer_id: 'customer-2', baleId: 'old-bale', quantity: 3, total: 300 },
].map((order) => ({ owner_id: owner, sold_at: soldAt, fulfillment_method: 'pickup', delivery_status: 'delivered', payment_status: 'paid', payment_method: 'cash', paid_amount: order.total, first_payment_amount: order.total, first_payment_method: 'cash', first_payment_at: new Date().toISOString(), second_payment_amount: 0, delivery_cost: 0, delivery_charge: 0, ...order }))
const expenses = []
const commitments = []
const history = []
const cashCounts = []
const baleOtherExpenseItems = []
let importBody = null
let paymentReportBody = null
const paymentStatus = {
  plan_code: 'standard_monthly', amount_cents: 75000, currency_code: 'NIO', billing_status: 'grace', access_status: 'active',
  due_at: '2026-12-01T18:00:00Z', grace_ends_at: '2099-12-04T18:00:00Z', can_report: true, blocked_reason: null,
  bank: { bank_name: 'Banco de prueba', account_holder: 'Titular de prueba', account_number: '0000-1111-2222', account_currency: 'NIO', instructions: 'Pon el nombre de tu negocio en la descripción.' },
  last_report: { id: 'r-old', status: 'rejected', bank_reference: 'VIEJA1', paid_on: '2026-11-30', amount_cents: 75000, review_note: 'No aparece en el banco', created_at: '2026-11-30T18:00:00Z' },
}
const productRows = []
const variantRows = []
let productPurchaseBody
const unitsBales = []
const unitsInventory = []
const extraCategories = [{ category_id: 'unused-blouses', name: 'Blusas' }, { category_id: 'unused-other', name: 'Otros' }]
const categoryPrices = {}
let businessSettings = null
const businessProfile = {
  owner_id: owner,
  business_name: 'Tienda de prueba',
  activity_description: 'Venta por lotes',
  template_key: 'legacy_bales',
  template_version: 1,
  inventory_mode: 'batches',
  tracks_variants: false,
  sales_mode: 'both',
  fulfillment_methods: ['pickup', 'delivery'],
  vocabulary: { purchaseSingular: 'Paca', purchasePlural: 'Pacas', inventoryUnitSingular: 'Pieza', inventoryUnitPlural: 'Piezas' },
  onboarding_status: 'completed',
  onboarding_step: 7,
  onboarding_draft: {},
  completed_at: soldAt,
}
const businessTemplates = [
  { template_key: 'legacy_bales', version: 1, name: 'Venta por pacas o lotes', description: 'Compatible', is_active: true, config: { suggested_categories: [], vocabulary: businessProfile.vocabulary } },
  { template_key: 'general_store', version: 1, name: 'Tienda general', description: 'Para diferentes tipos de productos.', is_active: true, config: { suggested_categories: ['Abarrotes', 'Hogar', 'Cuidado personal'], vocabulary: { purchaseSingular: 'Compra', purchasePlural: 'Compras', inventoryUnitSingular: 'Producto', inventoryUnitPlural: 'Productos' } } },
  { template_key: 'manual', version: 1, name: 'Configuración manual', description: 'Sin sugerencias iniciales.', is_active: true, config: { suggested_categories: [], vocabulary: { purchaseSingular: 'Compra', purchasePlural: 'Compras', inventoryUnitSingular: 'Producto', inventoryUnitPlural: 'Productos' } } },
]
const errors = []
let baleRegistrationCalls = 0
let baleRegistrationBody
let saleRegistrationBody
const deliveryStatusCalls = []
let onboardingDraftCalls = 0
let onboardingCompletionBody
let accountRole = 'owner'

const server = spawn(process.execPath, [fileURLToPath(new URL('../node_modules/vite/bin/vite.js', import.meta.url)), '--host', '127.0.0.1', '--port', '5179', '--strictPort'], {
  cwd: fileURLToPath(new URL('../', import.meta.url)), windowsHide: true, stdio: 'pipe',
  env: { ...process.env, VITE_SUPABASE_URL: 'https://paca-ui-test.supabase.co', VITE_SUPABASE_PUBLISHABLE_KEY: 'test-public-key', VITE_ADMIN_APP_URL: 'https://admin-ui-test.example', VITE_ALLOW_PUBLIC_SIGNUP: 'true', VITE_SIGNUP_ACCESS_CODE: 'obsolete-test-value' },
})
let serverOutput = ''
server.stdout.on('data', (data) => { serverOutput += data })
server.stderr.on('data', (data) => { serverOutput += data })
let browser
try {
  const deadline = Date.now() + 30000
  while (true) {
    try { if ((await fetch(origin)).ok) break } catch { /* espera el servidor local */ }
    if (server.exitCode !== null || Date.now() > deadline) throw new Error('Vite no inicio: ' + serverOutput)
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  const executablePath = process.env.PACA_BROWSER_PATH || [
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
  ].find((path) => existsSync(path))
  browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) })
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  page.on('pageerror', (error) => errors.push(error.message))
  const exp = Math.floor(Date.now() / 1000) + 7200
  const user = { id: owner, aud: 'authenticated', role: 'authenticated', email: 'test@example.com', user_metadata: { username: 'Isaac' }, app_metadata: { provider: 'email' } }
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url')
  const session = { user, token_type: 'bearer', expires_at: exp, expires_in: 7200, refresh_token: 'test-only', access_token: encode({ alg: 'HS256', typ: 'JWT' }) + '.' + encode({ sub: owner, aud: 'authenticated', role: 'authenticated', exp }) + '.test' }
  await page.addInitScript((value) => { localStorage.setItem('sb-paca-ui-test-auth-token', JSON.stringify(value)) }, session)
  await page.route('https://paca-ui-test.supabase.co/**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const table = url.pathname.split('/').at(-1)
    const method = request.method()
    const body = method === 'GET' ? null : request.postDataJSON()
    let result = []
    if (table === 'activate-account') result = body?.action === 'preview' ? { invitation: { business_name: null, owner_name: 'Ana Pérez', username: 'ana.perez', legal_terms_version: LEGAL_TERMS_VERSION, privacy_version: PRIVACY_VERSION } } : { activated: true, username: 'ana.perez', ownerName: 'Ana Pérez' }
    else if (table === 'profiles') result = [{ id: owner, display_name: 'Isaac', account_role: accountRole, access_status: 'active', service_plan: accountRole === 'admin' ? 'internal' : 'trial', legal_terms_version: LEGAL_TERMS_VERSION, privacy_version: PRIVACY_VERSION, terms_accepted_at: soldAt, privacy_accepted_at: soldAt }]
    else if (table === 'business_profiles') result = [businessProfile]
    else if (table === 'get_my_payment_status') result = paymentStatus
    else if (table === 'submit_payment_report') {
      paymentReportBody = body
      Object.assign(paymentStatus, { can_report: false, blocked_reason: 'pending', last_report: { id: 'r-new', status: 'pending', bank_reference: body.p_bank_reference, paid_on: body.p_paid_on, amount_cents: 75000, trust_ends_at: '2099-12-07T18:00:00Z', created_at: new Date().toISOString() } })
      result = { report_id: 'r-new', trust_granted: true, trust_ends_at: '2099-12-07T18:00:00Z' }
    }
    else if (table === 'support_sessions') result = [{ id: 'support-1', reason: 'Revisamos un saldo reportado por el negocio', started_at: new Date(Date.now() - 3600000).toISOString() }]
    else if (table === 'business_templates') result = businessTemplates
    else if (table === 'update_business_profile') {
      Object.assign(businessProfile, {
        business_name: body.p_business_name,
        activity_description: body.p_activity_description,
        vocabulary: body.p_vocabulary,
      })
      result = businessProfile
    }
    else if (table === 'save_business_onboarding_draft') {
      onboardingDraftCalls += 1
      Object.assign(businessProfile, {
        onboarding_status: 'in_progress',
        onboarding_step: body.p_step,
        onboarding_draft: body.p_draft,
      })
      result = businessProfile
    }
    else if (table === 'complete_business_onboarding') {
      onboardingCompletionBody = body
      const template = businessTemplates.find((item) => item.template_key === body.p_template_key)
      Object.assign(businessProfile, {
        business_name: body.p_business_name,
        activity_description: body.p_activity_description,
        template_key: template.template_key,
        template_version: template.version,
        inventory_mode: body.p_inventory_mode,
        tracks_variants: body.p_tracks_variants,
        sales_mode: body.p_sales_mode,
        fulfillment_methods: body.p_fulfillment_methods,
        vocabulary: template.config.vocabulary,
        onboarding_status: 'completed',
        onboarding_step: 7,
        onboarding_draft: {},
        completed_at: new Date().toISOString(),
      })
      result = businessProfile
    }
    else if (table === 'bale_summary') result = [...bales, ...unitsBales]
    else if (table === 'inventory_summary') result = [{ category_id: 'category-1', name: 'Pantalones', ...categoryPrices, received_pieces: bales.filter((bale) => !bale.archived_at).reduce((sum, bale) => sum + bale.received_pieces, 0), available_pieces: bales.filter((bale) => !bale.archived_at).reduce((sum, bale) => sum + bale.available_pieces, 0) }, ...extraCategories]
    else if (table === 'business_settings') {
      if (method === 'POST') businessSettings = body
      result = businessSettings ? [businessSettings] : []
    }
    else if (table === 'save_category_price_rules') {
      for (const rule of body.p_rules) Object.assign(rule.category_id === 'category-1' ? categoryPrices : extraCategories.find((category) => category.category_id === rule.category_id), rule)
    }
    else if (table === 'categories') {
      if (method === 'POST') {
        const added = { category_id: extraCategories.some((item) => item.category_id === 'added-category') ? 'added-category-' + extraCategories.length : 'added-category', ...body }
        extraCategories.push(added)
        // insert(...).select().single() pide un objeto, no la lista.
        if ((request.headers().accept || '').includes('vnd.pgrst.object')) return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ id: added.category_id, name: added.name }) })
      }
      if (method === 'PATCH') Object.assign(extraCategories.find((item) => 'eq.' + item.category_id === url.searchParams.get('id')), body)
      result = extraCategories
    }
    else if (table === 'bale_inventory_pricing') result = [...unitsInventory, ...bales.map((bale) => ({ id: bale.id + '-inventory', bale_id: bale.id, bale_code: bale.code, category_id: 'category-1', category_name: 'Pantalones', received_quantity: bale.received_pieces, sold_quantity: bale.sold_pieces, damaged_quantity: 0, available_quantity: bale.available_pieces, is_active: !bale.archived_at, bale_archived_at: bale.archived_at, price_level: 'economic', estimated_unit_cost: 57, recommended_unit_price: 100, target_profit_amount: 4000 }))]
    else if (table === 'bale_other_expense_items') result = baleOtherExpenseItems
    else if (table === 'customer_summary') result = customers.map((customer) => ({ ...customer, purchases: 1, total_spent: orders.filter((order) => order.customer_id === customer.id).reduce((sum, order) => sum + order.total, 0) }))
    else if (table === 'sales') result = orders.map((order) => ({ ...order, merchandise_total: order.total, estimated_merchandise_cost: order.quantity * 57, additional_payments: [], customer: customers.find((customer) => customer.id === order.customer_id), sale_items: [{ id: order.id + '-item', category_id: 'category-1', quantity: order.quantity, unit_price: 100, reference_unit_cost: 57, recommended_unit_price: 100, category: { id: 'category-1', name: 'Pantalones' }, sale_item_allocations: [{ quantity: order.quantity, inventory: { id: order.baleId + '-inventory', bale: bales.find((bale) => bale.id === order.baleId) } }] }] }))
    else if (table === 'sale_item_allocations') result = orders.map((order) => ({ quantity: order.quantity, sale_item: { unit_price: 100 }, inventory: { bale_id: order.baleId } }))
    else if (table === 'expenses') {
      if (method === 'POST') expenses.push({ id: 'expense-' + expenses.length, ...body })
      result = expenses
    } else if (table === 'update_business_expense') {
      const expense = expenses.find((item) => item.id === body.p_expense_id)
      Object.assign(expense, { concept: body.p_concept, amount: body.p_amount, expense_date: body.p_expense_date, category: body.p_category, payment_method: body.p_payment_method, bale_id: body.p_bale_id, notes: body.p_notes })
      result = expense
    } else if (table === 'cash_reconciliations') result = cashCounts
    else if (table === 'save_cash_reconciliation') {
      const collected = orders.reduce((sum, order) => sum + order.first_payment_amount, 0)
      const cashExpenses = expenses.filter((expense) => expense.payment_method === 'cash').reduce((sum, expense) => sum + expense.amount, 0)
      const expected = body.p_opening + collected + body.p_other_income - cashExpenses - body.p_other_outflows
      result = { id: 'cash-' + cashCounts.length, start_date: body.p_start_date, end_date: body.p_end_date, expected_amount: expected, counted_amount: body.p_counted, difference: body.p_counted - expected, created_at: new Date().toISOString() }
      cashCounts.push(result)
    } else if (table === 'monthly_expense_commitments') {
      if (method === 'POST') commitments.push({ id: 'commitment-' + commitments.length, is_active: true, ...body })
      if (method === 'PATCH') Object.assign(commitments.find((item) => 'eq.' + item.id === url.searchParams.get('id')), body)
      result = commitments
    } else if (table === 'business_history') result = history
    else if (table === 'set_bale_archived') {
      const bale = bales.find((item) => item.id === body.p_bale_id)
      bale.archived_at = body.p_archived ? new Date().toISOString() : null
      history.push({ id: 'event-1', entity_id: bale.id, entity_type: 'bale', action: 'archived', description: 'Paca archivada sin borrar sus datos.', after_state: bale, created_at: new Date().toISOString() })
    } else if (table === 'create_bale_with_expense_details') {
      baleRegistrationCalls += 1
      baleRegistrationBody = body
      const quantity = body.p_category_entries.reduce((sum, entry) => sum + entry.quantity, 0)
      const otherExpenses = body.p_other_expense_items.reduce((sum, item) => sum + item.amount, 0)
      const bale = { id: 'atomic-bale', code: 'PAC-0004', owner_id: owner, created_at: soldAt,
        purchase_date: body.p_purchase_date, purchase_cost: body.p_purchase_cost,
        transport_cost: body.p_transport_cost, other_expenses: otherExpenses,
        target_profit_amount: body.p_target_profit_amount, received_pieces: quantity,
        sold_pieces: 0, damaged_pieces: 0, available_pieces: quantity }
      bales.push(bale)
      body.p_other_expense_items.forEach((item, sortOrder) => baleOtherExpenseItems.push({ id: 'other-' + sortOrder, bale_id: bale.id, concept: item.concept, amount: item.amount, sort_order: sortOrder }))
      result = bale
    } else if (table === 'update_bale_with_expense_details') {
      const bale = bales.find((item) => item.id === body.p_bale_id)
      Object.assign(bale, {
        purchase_date: body.p_purchase_date,
        purchase_cost: body.p_purchase_cost,
        transport_cost: body.p_transport_cost,
        target_profit_amount: body.p_target_profit_amount,
        other_expenses: body.p_other_expense_items === null ? bale.other_expenses : body.p_other_expense_items.reduce((sum, item) => sum + item.amount, 0),
      })
      if (body.p_other_expense_items !== null) {
        baleOtherExpenseItems.splice(0, baleOtherExpenseItems.length, ...baleOtherExpenseItems.filter((item) => item.bale_id !== bale.id))
        body.p_other_expense_items.forEach((item, sortOrder) => baleOtherExpenseItems.push({ id: 'edited-other-' + sortOrder, bale_id: bale.id, concept: item.concept, amount: item.amount, sort_order: sortOrder }))
      }
      result = bale
    } else if (table === 'products') result = productRows
    else if (table === 'product_variants') result = variantRows
    else if (table === 'save_product_details') {
      const product = { id: 'product-' + productRows.length, owner_id: owner, name: body.p_name, brand: body.p_brand, category_id: body.p_category_id, sale_price: body.p_sale_price, attributes: body.p_attributes, archived_at: null }
      productRows.push(product)
      body.p_variants.forEach((variant, index) => variantRows.push({ id: product.id + '-v' + index, owner_id: owner, product_id: product.id, value_1: variant.value_1, value_2: variant.value_2, sku: variant.sku, barcode: variant.barcode, sale_price: variant.sale_price, is_active: true, sort_order: index }))
      result = product
    } else if (table === 'import_products') {
      importBody = body
      result = body.p_products.length
    } else if (table === 'register_product_purchase_with_expiry') {
      productPurchaseBody = body
      const quantity = body.p_lines.reduce((sum, line) => sum + line.quantity, 0)
      const bale = { id: 'units-bale', code: 'PAC-0005', owner_id: owner, created_at: soldAt, purchase_mode: 'units',
        purchase_date: body.p_purchase_date, purchase_cost: body.p_lines.reduce((sum, line) => sum + line.quantity * line.unit_cost, 0),
        transport_cost: body.p_transport_cost, other_expenses: 0, target_profit_amount: body.p_target_profit_amount,
        received_pieces: quantity, sold_pieces: 0, damaged_pieces: 0, available_pieces: quantity }
      unitsBales.push(bale)
      body.p_lines.forEach((line, index) => {
        const variant = variantRows.find((row) => row.id === line.product_variant_id)
        const product = productRows.find((row) => row.id === variant.product_id)
        unitsInventory.push({ id: 'units-row-' + index, bale_id: bale.id, bale_code: bale.code, category_id: product.category_id, category_name: 'Pantalones', received_quantity: line.quantity, sold_quantity: 0, damaged_quantity: 0, available_quantity: line.quantity, is_active: true, bale_archived_at: null, price_level: 'standard', estimated_unit_cost: line.unit_cost + 10, recommended_unit_price: variant.sale_price ?? product.sale_price, target_profit_amount: 0, purchase_mode: 'units', product_variant_id: variant.id, product_id: product.id, product_name: product.name, variant_value_1: variant.value_1, variant_value_2: variant.value_2, unit_cost: line.unit_cost, landed_unit_cost: line.unit_cost + 10, expires_on: line.expires_on ?? null })
      })
      result = bale
    } else if (table === 'register_sale_with_items') {
      saleRegistrationBody = body
      result = { id: 'numeric-input-test-sale' }
    } else if (table === 'update_sale_delivery_status') {
      deliveryStatusCalls.push(body)
      const order = orders.find((item) => item.id === body.p_sale_id)
      if (order) order.delivery_status = body.p_delivery_status
      result = { id: body.p_sale_id, delivery_status: body.p_delivery_status }
    } else if (table === 'update_sale_order') {
      const order = orders.find((item) => item.id === body.p_sale_id)
      const quantity = body.p_items.reduce((sum, item) => sum + item.price_lines.reduce((n, line) => n + line.quantity, 0), 0)
      const bale = bales.find((item) => item.id === order.baleId)
      bale.sold_pieces += quantity - order.quantity
      bale.available_pieces -= quantity - order.quantity
      order.quantity = quantity
      order.total = quantity * 100
      order.payment_status = order.paid_amount < order.total ? 'partial' : 'paid'
    }
    await route.fulfill({ status: 200, contentType: 'application/json', headers: Array.isArray(result) ? { 'content-range': '0-' + Math.max(0, result.length - 1) + '/' + result.length } : {}, body: JSON.stringify(result) })
  })
  await page.route('**/api/**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }))
  await page.route('https://admin-ui-test.example/**', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<h1>Portal administrativo separado</h1>' }))

  await page.goto(origin)
  await page.getByRole('heading', { name: 'Vendiste hoy' }).waitFor()
  await page.getByText(/El equipo de soporte de ControlShop revisó tu cuenta en/).waitFor()
  await page.getByText(/Motivo: Revisamos un saldo reportado por el negocio/).waitFor()
  await page.getByRole('button', { name: 'Ocultar aviso de soporte', exact: true }).click()
  assert.equal(await page.getByText(/El equipo de soporte de ControlShop revisó/).count(), 0)
  await page.reload()
  await page.getByRole('heading', { name: 'Vendiste hoy' }).waitFor()
  await page.waitForTimeout(300)
  assert.equal(await page.getByText(/El equipo de soporte de ControlShop revisó/).count(), 0, 'el aviso descartado no vuelve a aparecer')
  console.log('OK: el negocio ve cuándo y por qué soporte revisó su cuenta en solo lectura, y puede ocultar el aviso.')
  // Inicio organizado por preguntas: cómo voy, atención, dinero y movimiento.
  for (const heading of ['Vendiste hoy', 'Requiere tu atención', 'Tu dinero', 'Paca en venta', 'Últimos pedidos']) {
    await page.getByRole('heading', { name: heading, exact: true }).waitFor()
  }
  assert.equal(await page.getByRole('button', { name: 'Esta semana', exact: true }).count(), 0, 'sin filtro de período')
  const hero = page.locator('section[aria-labelledby="sales-today-title"]')
  await hero.getByText('Esta semana', { exact: true }).waitFor()
  await hero.getByText('Este mes', { exact: true }).waitFor()
  assert.equal(await page.locator('#week-sales-title').count(), 1, 'una sola gráfica en la página')
  await page.getByRole('link', { name: /^Te deben: C\$/ }).waitFor()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
  // La compra en venta es la más antigua con existencias y sus pedidos se filtran.
  await page.getByText('PAC-0002', { exact: true }).waitFor()
  assert.ok(await page.locator('section[aria-labelledby="recent-sales-title"] li').count() <= 3, 'últimos pedidos: máximo 3')
  await page.getByRole('link', { name: 'Ver sus pedidos', exact: true }).click()
  await page.waitForURL('**/ventas?paca=old-bale')
  // La URL cambia un instante antes de dibujar Pedidos: esperar su título evita leer los nombres del inicio.
  await page.getByText('Pedidos de PAC-0002', { exact: true }).waitFor()
  await page.getByText('Otro cliente', { exact: true }).first().waitFor()
  assert.equal(await page.getByText('Clienta de prueba', { exact: true }).count(), 0)
  await page.getByLabel('Paca de los pedidos').selectOption('new-bale')
  await page.getByText('Clienta de prueba', { exact: true }).first().waitFor()
  assert.equal(await page.getByText('Otro cliente', { exact: true }).count(), 0)
  console.log('OK: inicio por preguntas sin filtro de período; la paca en venta es la más antigua y Ver sus pedidos filtra.')

  // Cifras muy grandes en el teléfono más angosto: se ven completas, sin cortarse ni "…".
  const bigOrder = orders[0]
  const savedBigOrder = { ...bigOrder }
  Object.assign(bigOrder, { total: 12345678.9, paid_amount: 1234567.5, first_payment_amount: 1234567.5, payment_status: 'partial' })
  await page.setViewportSize({ width: 360, height: 740 })
  await page.goto(origin + '/')
  await page.getByRole('heading', { name: 'Tu dinero', exact: true }).waitFor()
  await page.getByText(/^C\$12,345,/).first().waitFor()
  const clipped = await page.evaluate(() => [...document.querySelectorAll('main *')]
    .filter((element) => element.children.length === 0 && /C\$\d/.test(element.textContent ?? ''))
    .filter((element) => element.scrollWidth > element.clientWidth + 1 || element.getBoundingClientRect().right > (element.closest('section, a')?.getBoundingClientRect().right ?? Infinity) + 0.5)
    .map((element) => element.textContent))
  assert.deepEqual(clipped, [], 'cifras cortadas en el inicio a 360 px')
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
  Object.assign(bigOrder, savedBigOrder)
  await page.setViewportSize({ width: 390, height: 844 })
  console.log('OK: en el teléfono más angosto las cifras grandes del inicio se ven completas.')

  // Pedidos: filtros por lo que falta hacer y búsqueda por cliente.
  await page.goto(origin + '/ventas')
  await page.getByRole('button', { name: /^Entregados\s*2$/ }).waitFor()
  await page.getByRole('button', { name: /^Por cobrar\s*0$/ }).click()
  await page.getByText('No hay pedidos por cobrar.', { exact: true }).waitFor()
  await page.waitForURL('**/ventas?estado=cobrar')
  await page.getByRole('button', { name: /^Todos\s*2$/ }).click()
  await page.getByPlaceholder('Buscar cliente').fill('otro')
  await page.getByText('Otro cliente', { exact: true }).waitFor()
  assert.equal(await page.getByText('Clienta de prueba', { exact: true }).count(), 0)
  await page.getByPlaceholder('Buscar cliente').fill('')
  await page.getByText('Clienta de prueba', { exact: true }).waitFor()
  assert.equal(await page.getByText('Pagado', { exact: true }).count(), 2)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
  console.log('OK: pedidos se filtran por cobrar, entregar o entregados, con contadores, y se buscan por cliente.')

  bales[1].available_pieces = 0
  await page.goto(origin)
  await page.getByText('PAC-0003', { exact: true }).waitFor()
  await page.getByText('Sin existencias en paca: PAC-0002', { exact: true }).waitFor()
  // En Inicio no emerge lo que ya está en "Requiere tu atención".
  assert.equal(await page.getByRole('complementary', { name: 'Aviso del negocio' }).count(), 0)
  bales[1].available_pieces = 97
  console.log('OK: al agotarse una paca, el inicio pasa a la siguiente y lo muestra en Requiere tu atención.')

  await page.goto(origin + '/ventas/nueva')
  // La compra de origen se propone sola: la más antigua con existencias.
  await page.getByRole('heading', { name: '¿Qué vendiste?', exact: true }).waitFor()
  assert.equal(await page.getByLabel('Paca de origen').inputValue(), 'old-bale-inventory')
  assert.equal(await page.locator('.bottom-navigation').count(), 0, 'sin barra inferior durante la venta')
  await page.getByRole('button', { name: 'Sumar uno a cantidad 1', exact: true }).click()
  assert.equal(await page.getByLabel('Cantidad 1', { exact: true }).inputValue(), '2')
  await page.getByRole('button', { name: 'Restar uno a cantidad 1', exact: true }).click()
  assert.equal(await page.getByLabel('Cantidad 1', { exact: true }).inputValue(), '1')
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
  await page.getByLabel('Paca de origen').selectOption('old-bale-inventory')
  const newPrice = page.getByLabel(/Precio por pieza/)
  await newPrice.fill('')
  assert.equal(await newPrice.inputValue(), '')
  await newPrice.pressSequentially('250')
  assert.equal(await newPrice.inputValue(), '250')
  const newQuantity = page.getByLabel('Cantidad 1', { exact: true })
  await newQuantity.fill('')
  assert.equal(await newQuantity.inputValue(), '')
  await newQuantity.pressSequentially('3')
  assert.equal(await newQuantity.inputValue(), '3')
  await page.getByRole('button', { name: 'Registrar pedido', exact: true }).click()
  await page.getByRole('heading', { name: 'Pedido registrado', exact: true }).waitFor()
  assert.deepEqual(saleRegistrationBody.p_items[0].price_lines, [{ quantity: 3, unit_price: 250 }])
  assert.match(saleRegistrationBody.p_client_request_id, /^[0-9a-f-]{36}$/, 'cada venta lleva su clave para no duplicarse al reintentar')
  assert.equal('p_sold_at' in saleRegistrationBody, false, 'una venta de hoy no manda fecha')
  // Venta de mostrador que el cliente se llevó: queda entregada, no "Por preparar".
  assert.deepEqual(deliveryStatusCalls.at(-1), { p_sale_id: 'numeric-input-test-sale', p_delivery_status: 'delivered' })
  await page.getByText(/Entregado en tienda/).waitFor()
  console.log('OK: precio y cantidad se vacian sin cero pegado y se envian como numeros al registrar.')

  await page.goto(origin + '/clientes/customer-1')
  await page.getByRole('link', { name: 'Editar artículos, cliente o entrega' }).first().click()
  const editPrice = page.getByLabel(/Precio por pieza/)
  await editPrice.fill('')
  assert.equal(await editPrice.inputValue(), '')
  await editPrice.pressSequentially('100')
  assert.equal(await editPrice.inputValue(), '100')
  await page.getByLabel('Cantidad', { exact: true }).fill('10')
  await page.getByRole('button', { name: 'Guardar pedido' }).click()
  await page.waitForURL('**/ventas')
  await page.getByText('Otro cliente', { exact: true }).waitFor()
  assert.equal(orders[0].total, 1000)
  assert.equal(orders[0].paid_amount, 800)
  assert.equal(await page.getByText('Clienta de prueba', { exact: true }).count(), 1)
  console.log('OK: editar pedido entregado conserva pago y vuelve a mostrar los otros pedidos.')

  // Estado de cuenta y recibo: hoja imprimible con PDF y WhatsApp.
  await page.goto(origin + '/clientes/customer-1')
  await page.getByRole('link', { name: 'Estado de cuenta', exact: true }).click()
  await page.waitForURL('**/clientes/customer-1/estado-de-cuenta')
  await page.getByText('Debe hoy', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Guardar PDF / Imprimir' }).waitFor()
  assert.match(await page.getByRole('link', { name: 'Mandar por WhatsApp' }).getAttribute('href'), /^https:\/\/wa\.me\/\d*\?text=Hola/)
  assert.equal(await page.evaluate(() => /C\$[\d,]+\.\d/.test(document.querySelector('.print-sheet').textContent)), false, 'montos sin centavos')
  if (process.env.SHOT_DIR) await shootSheet(page, 'estado-de-cuenta')
  await page.goto(origin + '/ventas')
  await page.getByRole('link', { name: 'Recibo', exact: true }).first().click()
  await page.waitForURL('**/ventas/*/recibo')
  await page.getByText('Saldo', { exact: true }).waitFor()
  await page.getByText('Entrega:', { exact: true }).waitFor()
  assert.match(await page.getByRole('link', { name: 'Mandar por WhatsApp' }).getAttribute('href'), /^https:\/\/wa\.me\/\d*\?text=Hola/)
  if (process.env.SHOT_DIR) await shootSheet(page, 'recibo')
  console.log('OK: estado de cuenta y recibo se abren como hoja imprimible con PDF y WhatsApp.')

  // Descargas: PDF de la lista filtrada, CSV y estados de cuenta de todos.
  const exportShots = process.env.DESCARGAS_DIR
  const shootBoth = async (name) => {
    if (!exportShots) return
    const original = page.viewportSize()
    for (const [width, height] of [[390, 844], [1440, 900]]) {
      await page.setViewportSize({ width, height })
      await page.waitForTimeout(200)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, name + ' sin desborde a ' + width)
      await page.screenshot({ path: exportShots + '/' + name + '-' + width + '.png' })
    }
    await page.setViewportSize(original)
  }
  await page.goto(origin + '/clientes')
  await page.getByText('Clienta de prueba', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Descargar', exact: true }).click()
  await page.getByRole('menuitem', { name: 'PDF para imprimir' }).waitFor()
  await shootBoth('clientes-menu')
  await page.getByRole('menuitem', { name: 'PDF para imprimir' }).click()
  const sheet = page.locator('.print-sheet')
  await sheet.getByText('Clienta de prueba', { exact: true }).waitFor()
  await sheet.getByText('Filtro:', { exact: true }).waitFor()
  await sheet.locator('tfoot').getByText('Total', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Guardar PDF / Imprimir' }).waitFor()
  await shootBoth('clientes-pdf')
  if (exportShots) {
    await page.emulateMedia({ media: 'print' })
    await shootBoth('clientes-impresion')
    await page.emulateMedia({ media: 'screen' })
  }
  await page.getByRole('button', { name: 'Cerrar', exact: true }).click()
  await page.getByRole('button', { name: 'Descargar', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Estados de cuenta de todos' }).click()
  await sheet.getByText('Debe hoy', { exact: true }).first().waitFor()
  assert.equal(await sheet.getByText('Estado de cuenta', { exact: true }).count(), customers.length, 'un estado de cuenta por cliente')
  assert.equal(await sheet.locator('.print-break').count(), customers.length - 1, 'salto de página entre clientes')
  if (exportShots) {
    await page.emulateMedia({ media: 'print' })
    await shootBoth('estados-impresion')
    await page.emulateMedia({ media: 'screen' })
  }
  await page.keyboard.press('Escape')
  await page.goto(origin + '/ventas')
  await page.getByRole('button', { name: 'Descargar', exact: true }).click()
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('menuitem', { name: 'Excel (CSV)' }).click()])
  assert.match(download.suggestedFilename(), /^pedidos-\d{4}-\d{2}-\d{2}\.csv$/)
  const csv = await readFile(await download.path(), 'utf8')
  assert.ok(csv.startsWith('\uFEFFFecha,Cliente,Entrega,Total,Pagado,Saldo\r\n'), 'CSV con BOM y encabezados')
  assert.match(csv, /\r\nTotal,,,\d+(\.\d+)?,\d/)
  await shootBoth('pedidos-boton')
  console.log('OK: descargas de listas en PDF y CSV, y estados de cuenta de todos.')

  await page.goto(origin + '/gastos')
  await page.getByLabel('Concepto', { exact: true }).fill('Bolsas de prueba')
  await page.getByLabel('Monto en córdobas').fill('99999999999999')
  await page.getByText('El monto máximo es C$99,999,999.99.').waitFor()
  await page.getByRole('button', { name: 'Guardar gasto pagado' }).click()
  assert.equal(expenses.length, 0, 'un monto fuera del tope no debe enviarse')
  // Sin red: el mensaje debe estar en español y no debe guardarse nada.
  await page.getByLabel('Monto en córdobas').fill('200')
  await page.route('https://paca-ui-test.supabase.co/rest/v1/expenses*', (route) => route.abort('internetdisconnected'))
  await page.getByRole('button', { name: 'Guardar gasto pagado' }).click()
  await page.getByText(/No pudimos conectar con el servidor/).waitFor()
  assert.equal(await page.getByText(/Failed to fetch|TypeError/).count(), 0)
  assert.equal(expenses.length, 0)
  await page.unroute('https://paca-ui-test.supabase.co/rest/v1/expenses*')
  console.log('OK: gastos rechaza montos fuera del tope y explica en español cuando no hay conexión.')
  await page.getByLabel('Monto en córdobas').fill('200')
  await page.getByRole('button', { name: 'Guardar gasto pagado' }).click()
  await page.getByText('Bolsas de prueba', { exact: true }).waitFor()
  await page.getByLabel('Concepto habitual').fill('Luz')
  await page.getByLabel('Cuánto reservar cada mes').fill('500')
  await page.getByRole('button', { name: 'Agregar meta mensual' }).click()
  await page.getByRole('button', { name: 'Editar', exact: true }).click()
  await page.getByLabel('Cuánto reservar cada mes').fill('700')
  await page.getByRole('button', { name: 'Guardar cambios de la meta' }).click()
  await page.getByText('C$700 / mes · Vigente', { exact: true }).waitFor()
  assert.equal(expenses[0].amount, 200)
  assert.equal(commitments[0].monthly_amount, 700)
  console.log('OK: registra gasto real y crea/corrige presupuesto mensual por separado.')

  // Inicio: la ganancia estimada es la de las ventas; el resultado después de gastos va aparte.
  await page.goto(origin + '/')
  await page.getByText(/^Ganancia estimada C\$/).first().waitFor()
  await page.getByText(/^Después de gastos del día \(C\$200\)/).waitFor()
  await page.screenshot({ path: process.env.PACA_SHOT_DIR ? process.env.PACA_SHOT_DIR + '/inicio-ganancia.png' : undefined })
  console.log('OK: el inicio separa la ganancia estimada de las ventas y el resultado después de gastos.')
  await page.goto(origin + '/gastos')
  await page.getByText('Bolsas de prueba', { exact: true }).waitFor()

  await page.getByRole('button', { name: 'Editar gasto', exact: true }).click()
  await page.getByLabel('Monto en córdobas').fill('150')
  await page.getByRole('button', { name: 'Cancelar edición del gasto' }).click()
  assert.equal(expenses[0].amount, 200)
  await page.getByRole('button', { name: 'Editar gasto', exact: true }).click()
  await page.getByLabel('Monto en córdobas').fill('150')
  await page.getByRole('button', { name: 'Guardar cambios del gasto' }).click()
  await page.getByText('Gasto corregido. Los reportes y el historial se actualizaron.').waitFor()
  assert.equal(expenses.length, 1)
  assert.equal(expenses[0].amount, 150)
  assert.equal(expenses[0].payment_method, 'cash')
  await page.goto(origin + '/caja')
  await page.getByLabel('Efectivo al inicio del período').fill('300')
  await page.getByLabel('Otras entradas de efectivo').fill('50')
  await page.getByLabel('Otras salidas de efectivo').fill('100')
  await page.getByLabel('Efectivo contado en caja').fill('1200')
  await page.getByLabel('Efectivo contado en caja').fill('1199.6')
  await page.getByText('Faltante de caja', { exact: true }).waitFor()
  await page.getByText('C$0.4', { exact: true }).waitFor()
  await page.getByLabel('Efectivo contado en caja').fill('1200')
  await page.getByText('Caja cuadrada', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Guardar arqueo' }).click()
  await page.getByText(/Arqueo guardado/).waitFor()
  await page.reload()
  await page.getByText('Esperado: C$1,200 · Contado: C$1,200 · Diferencia: C$0', { exact: true }).waitFor()
  assert.equal(cashCounts.length, 1)
  expenses[0].payment_method = 'unknown'
  await page.reload()
  await page.getByText(/Hay 1 gastos sin medio de pago/).waitFor()
  assert.equal(await page.getByRole('button', { name: 'Guardar arqueo' }).isDisabled(), true)
  expenses[0].payment_method = 'cash'
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
  console.log('OK: corrige gasto sin duplicar, cancela edición y guarda arqueo; gastos desconocidos bloquean cierre.')

  await page.goto(origin + '/pacas?paca=new-bale')
  page.once('dialog', (dialog) => dialog.accept())
  await page.getByRole('button', { name: 'Archivar paca y conservar historial' }).click()
  await page.getByRole('heading', { name: 'PAC-0002', exact: true }).waitFor()
  await page.goto(origin + '/ventas?archivo=1')
  await page.getByText('Clienta de prueba', { exact: true }).waitFor()
  await page.goto(origin + '/historial')
  await page.getByRole('heading', { name: 'En archivo: Paca · PAC-0003', exact: true }).waitFor()
  assert.equal(orders.length, 2)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
  assert.deepEqual(errors, [])
  console.log('OK: archiva, muestra la siguiente paca y conserva pedidos/historial sin errores de interfaz.')

  await page.goto(origin + '/pacas/nueva')
  await page.getByLabel(/Costo de compra/).fill('7000')
  // Transporte y otros gastos quedan ocultos hasta pedirlos.
  assert.equal(await page.getByLabel('Transporte').count(), 0)
  await page.getByRole('button', { name: 'Agregar transporte u otros gastos', exact: true }).click()
  await page.getByRole('button', { name: 'Agregar otro gasto', exact: true }).click()
  await page.getByLabel('Concepto de otro gasto 1').fill('Empaque')
  await page.getByLabel('Monto de otro gasto 1').fill('125.50')
  await page.getByLabel('Nombre', { exact: true }).fill('Pantalones')
  await page.getByLabel('Piezas', { exact: true }).fill('10')
  const levelOptions = page.getByRole('combobox', { name: /Nivel de precio/ }).locator('option')
  await levelOptions.first().waitFor({ state: 'attached' })
  const levels = await levelOptions.evaluateAll((items) => items.map((item) => item.value))
  assert.deepEqual(levels, ['', 'economic', 'standard', 'premium', 'custom'])
  if (process.env.PACA_SHOT_DIR) await page.screenshot({ path: process.env.PACA_SHOT_DIR + '/compra-' + page.viewportSize().width + '.png', fullPage: true })
  await page.getByRole('combobox', { name: /Nivel de precio/ }).selectOption('economic')
  await page.getByRole('button', { name: 'Registrar paca', exact: true }).click()
  await page.getByText('Registro completado', { exact: true }).waitFor()
  await page.getByRole('heading', { name: 'PAC-0004', exact: true }).waitFor()
  assert.equal(baleRegistrationCalls, 1)
  assert.deepEqual(baleRegistrationBody.p_other_expense_items, [{ concept: 'Empaque', amount: 125.5 }])
  await page.goto(origin + '/pacas?paca=atomic-bale')
  await page.getByText('Otros gastos de compra', { exact: false }).click()
  const expenseDetail = page.getByRole('listitem').filter({ hasText: 'Empaque' })
  await expenseDetail.getByText('Empaque', { exact: true }).waitFor()
  await expenseDetail.getByText('C$126', { exact: true }).waitFor()
  await page.getByRole('link', { name: 'Editar paca', exact: true }).click()
  await page.getByLabel('Monto de otro gasto 1').fill('150.25')
  await page.getByRole('button', { name: 'Guardar cambios', exact: true }).click()
  await page.waitForURL('**/pacas?paca=atomic-bale')
  await page.getByText('Otros gastos de compra', { exact: false }).click()
  await page.getByRole('listitem').filter({ hasText: 'Empaque' }).getByText('C$150', { exact: true }).waitFor()
  bales.find((item) => item.id === 'old-bale').other_expenses = 80
  await page.goto(origin + '/pacas?paca=old-bale')
  await page.getByText('Otros gastos de compra', { exact: false }).click()
  await page.getByText('Detalle anterior no desglosado.', { exact: false }).waitFor()
  await page.getByRole('link', { name: 'Editar paca', exact: true }).click()
  await page.getByRole('button', { name: 'Desglosar este total', exact: true }).waitFor()
  await page.getByRole('button', { name: 'Guardar cambios', exact: true }).click()
  await page.waitForURL('**/pacas?paca=old-bale')
  assert.equal(bales.find((item) => item.id === 'old-bale').other_expenses, 80)
  assert.equal(baleOtherExpenseItems.filter((item) => item.bale_id === 'old-bale').length, 0)
  assert.deepEqual(errors, [])
  console.log('OK: registra y corrige el desglose; los totales históricos se conservan sin inventar conceptos.')

  await page.goto(origin + '/preferencias')
  await page.getByRole('heading', { name: 'Pantalones', exact: true }).waitFor()
  assert.equal(await page.getByRole('heading', { name: 'Blusas', exact: true }).count(), 0)
  assert.equal(await page.getByRole('heading', { name: 'Otros', exact: true }).count(), 0)
  await page.getByRole('button', { name: 'Copiar C$100 a Económico de Pantalones', exact: true }).click()
  assert.equal(await page.getByLabel(/^Económico/).inputValue(), '100')
  await page.getByLabel(/^Económico/).fill('125')
  await page.getByLabel('Nombre de la nueva categoría').fill('Zapatos')
  await page.getByRole('button', { name: 'Agregar más', exact: true }).click()
  await page.getByRole('heading', { name: 'Zapatos', exact: true }).waitFor()
  assert.equal(await page.getByLabel(/^Económico/).first().inputValue(), '125')
  assert.equal(extraCategories.at(-1).is_user_created, true)
  await page.getByRole('button', { name: 'Guardar preferencias', exact: true }).click()
  await page.getByText('Preferencias guardadas correctamente.', { exact: true }).waitFor()
  assert.equal(categoryPrices.economic_price, 125)
  await page.reload()
  await page.getByRole('heading', { name: 'Zapatos', exact: true }).waitFor()
  assert.equal(await page.getByLabel(/^Económico/).first().inputValue(), '125')
  await page.getByRole('button', { name: 'Ventas y pacas', exact: true }).click()
  await page.getByRole('button', { name: 'Usar objetivo de última compra', exact: true }).click()
  assert.equal(await page.getByLabel('Ganancia deseada para nuevas pacas').inputValue(), '4000')
  await page.getByText('Valores copiados de tus registros. Pulsa Guardar preferencias para conservarlos.').waitFor()
  assert.equal(await page.getByRole('button', { name: 'Usar valores del último envío', exact: true }).count(), 0)
  await page.getByLabel('Costo habitual de delivery').fill('333')
  await page.getByRole('button', { name: 'Precios', exact: true }).click()
  await page.getByLabel('Nombre de la nueva categoría').fill('Blusas')
  await page.getByRole('button', { name: 'Agregar más', exact: true }).click()
  await page.getByText('Categoría agregada. No se creó inventario ni una compra.').waitFor()
  await page.getByRole('button', { name: 'Ventas y pacas', exact: true }).click()
  assert.equal(await page.getByLabel('Costo habitual de delivery').inputValue(), '333')
  await page.getByRole('button', { name: 'Guardar preferencias', exact: true }).click()
  await page.getByText('Preferencias guardadas correctamente.', { exact: true }).waitFor()
  assert.equal(businessSettings.default_delivery_cost, 333)
  await page.reload()
  await page.getByRole('button', { name: 'Ventas y pacas', exact: true }).click()
  assert.equal(await page.getByLabel('Costo habitual de delivery').inputValue(), '333')
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
  assert.deepEqual(errors, [])
  console.log('OK: categorías reales sin supuestos, última venta copiable, agregar categoría conserva borradores y persiste; objetivo viene de última compra.')

  await page.goto(origin + '/ajustes')
  await page.getByRole('heading', { name: 'Ajustes', exact: true }).waitFor()
  assert.equal(await page.getByText('Venta por pacas o lotes', { exact: true }).count(), 1)
  await page.getByLabel('Nombre visible del negocio').fill('Comercio de prueba')
  await page.getByLabel('Una compra o lote').fill('Lote')
  await page.getByLabel('Varias compras o lotes').fill('Lotes')
  await page.getByRole('button', { name: 'Guardar ajustes', exact: true }).click()
  await page.getByText('Información del negocio actualizada.', { exact: true }).waitFor()
  assert.equal(businessProfile.business_name, 'Comercio de prueba')
  assert.equal(businessProfile.vocabulary.purchasePlural, 'Lotes')
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
  console.log('OK: Ajustes carga el perfil migrado y guarda identidad y vocabulario del negocio.')

  // Pagar mensualidad: monto, datos para transferir, motivo del rechazo anterior y aviso.
  await page.goto(origin + '/pagar')
  await page.getByRole('heading', { name: 'Tu pago está vencido', exact: true }).waitFor()
  await page.getByText('0000-1111-2222', { exact: true }).waitFor()
  await page.getByText(/No aparece en el banco/).waitFor()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
  if (process.env.SHOT_DIR) await page.screenshot({ path: process.env.SHOT_DIR + '/pagar-' + page.viewportSize().width + '.png', fullPage: true })
  await page.getByRole('button', { name: 'Avisar mi pago', exact: true }).click()
  await page.getByText(/al menos 3 caracteres/).waitFor()
  assert.equal(paymentReportBody, null, 'no envía con la referencia vacía')
  await page.getByLabel('Número de comprobante o referencia').fill('  REF-2024  ')
  await page.getByRole('button', { name: 'Avisar mi pago', exact: true }).click()
  await page.getByText(/Recibimos tu aviso. Puedes seguir usando ControlShop hasta el/).waitFor()
  assert.equal(paymentReportBody.p_bank_reference, 'REF-2024')
  assert.equal(paymentReportBody.p_paid_on, today)
  assert.equal(await page.getByRole('button', { name: 'Avisar mi pago', exact: true }).count(), 0, 'no se puede avisar dos veces')
  if (process.env.SHOT_DIR) await page.screenshot({ path: process.env.SHOT_DIR + '/pagar-enviado-' + page.viewportSize().width + '.png', fullPage: true })
  assert.deepEqual(errors, [])
  console.log('OK: Pagar mensualidad muestra monto, datos para transferir y el rechazo anterior, valida y envía el aviso una sola vez.')

  // Cliente repetido: avisa una vez con la ficha existente; el segundo toque registra igual.
  await page.goto(origin + '/clientes/nuevo')
  await page.getByLabel(/^Nombre/).first().fill('  CLIENTA de prueba ')
  await page.getByRole('button', { name: 'Registrar cliente', exact: true }).click()
  await page.getByText('¿Es la misma persona?', { exact: true }).waitFor()
  await page.getByRole('link', { name: /Clienta de prueba/ }).waitFor()
  await page.getByRole('button', { name: 'Registrar igual', exact: true }).waitFor()
  await page.getByLabel(/^Nombre/).first().fill('Persona distinta')
  assert.equal(await page.getByText('¿Es la misma persona?', { exact: true }).count(), 0, 'al cambiar el nombre el aviso desaparece')
  console.log('OK: Nuevo cliente avisa si ya existe alguien con ese nombre, sin bloquear.')

  // Venta que queda debiendo en tienda: no ofrece "Ya se lo llevó" (no se puede entregar sin pagar todo).
  await page.goto(origin + '/ventas/nueva')
  await page.getByRole('button', { name: 'Quedó debiendo', exact: true }).click()
  assert.equal(await page.getByText('Ya se lo llevó', { exact: false }).count(), 0)
  await page.getByText(/lo marcas entregado cuando termine de pagar/).waitFor()
  await page.getByRole('button', { name: 'Pagó todo', exact: true }).click()
  await page.getByText('Ya se lo llevó', { exact: false }).first().waitFor()
  console.log('OK: venta fiada en tienda no intenta marcarse entregada; pagada completa sí ofrece "Ya se lo llevó".')

  // Venta de otro día: la fecha se abre a pedido, no admite el futuro y avisa el día elegido.
  await page.getByRole('button', { name: '¿Fue otro día? Cambiar fecha', exact: true }).click()
  const saleDate = page.getByLabel('Fecha de la venta')
  assert.equal(await saleDate.inputValue(), today)
  assert.equal(await saleDate.getAttribute('max'), today)
  const yesterday = new Date(Date.parse(today + 'T12:00:00Z') - 86400e3).toISOString().slice(0, 10)
  await saleDate.fill(yesterday)
  await page.getByText(/Se anotará como venta del/).waitFor()
  await page.getByRole('button', { name: 'Fue hoy', exact: true }).click()
  await page.getByRole('button', { name: '¿Fue otro día? Cambiar fecha', exact: true }).waitFor()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
  console.log('OK: la venta puede anotarse con una fecha pasada, con tope en hoy.')

  Object.assign(businessProfile, {
    business_name: '', activity_description: null, template_key: null, template_version: null,
    inventory_mode: null, tracks_variants: false, sales_mode: null,
    fulfillment_methods: ['pickup'], onboarding_status: 'pending', onboarding_step: 0,
    onboarding_draft: {}, completed_at: null,
  })
  const draftCallsBeforeOpening = onboardingDraftCalls
  await page.goto(origin)
  await page.waitForURL('**/configurar-negocio')
  await page.getByRole('heading', { name: 'Cuéntanos sobre tu negocio', exact: true }).waitFor()
  await page.waitForTimeout(1300)
  assert.equal(onboardingDraftCalls, draftCallsBeforeOpening, 'abrir el asistente no guarda un borrador vacío')
  await page.getByLabel('Nombre del negocio').fill('Variedades Luna')
  // Escritura real, tecla por tecla, cruzando varios autoguardados: no debe perder letras.
  const typedDescription = 'Vendo ropa y calzado por redes sociales y en un local con entregas'
  const consoleErrors = []
  page.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text()) })
  const draftCallsBeforeTyping = onboardingDraftCalls
  const descriptionField = page.getByLabel(/Qué vendes/)
  await descriptionField.click()
  await descriptionField.pressSequentially(typedDescription, { delay: 45 })
  await page.waitForTimeout(1200)
  assert.equal(await descriptionField.inputValue(), typedDescription, 'la descripción no debe perder letras al escribir')
  assert.ok(onboardingDraftCalls > draftCallsBeforeTyping, 'el autoguardado se ejecutó durante la escritura')
  assert.deepEqual(consoleErrors.filter((text) => /Maximum update depth/.test(text)), [])
  await page.getByRole('button', { name: 'Continuar', exact: true }).click()
  await page.getByRole('heading', { name: '¿Qué tipo de negocio tienes?', exact: true }).waitFor()
  assert.equal(await page.getByText('Venta por pacas o lotes', { exact: true }).count(), 0)
  await page.getByRole('button', { name: /Tienda general/ }).click()
  await page.getByRole('button', { name: 'Continuar', exact: true }).click()
  await page.getByRole('button', { name: /Por unidades/ }).click()
  await page.getByRole('button', { name: 'Continuar', exact: true }).click()
  await page.getByRole('button', { name: /Ambas formas/ }).click()
  await page.getByRole('button', { name: 'Continuar', exact: true }).click()
  await page.getByRole('button', { name: /Envío o delivery/ }).click()
  await page.getByRole('button', { name: 'Continuar', exact: true }).click()
  await page.getByText('Abarrotes', { exact: true }).waitFor()
  assert.equal(onboardingCompletionBody, undefined)
  await page.getByText('Todavía no agregaste categorías.', { exact: true }).waitFor()
  if (process.env.PACA_SHOT_DIR) await page.screenshot({ path: process.env.PACA_SHOT_DIR + '/onb-' + page.viewportSize().width + '.png' })
  for (const suggestion of ['Abarrotes', 'Hogar', 'Cuidado personal']) await page.getByRole('button', { name: suggestion, exact: true }).click()
  await page.getByLabel('Nueva categoría').fill('Zapatos')
  await page.getByRole('button', { name: 'Agregar', exact: true }).click()
  await page.getByRole('button', { name: 'Continuar', exact: true }).click()
  await page.getByText('Retiro o entrega directa y Envío o delivery', { exact: true }).waitFor()
  await page.getByText(typedDescription, { exact: true }).waitFor()
  await page.getByText('No por ahora', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Preparar mi sistema', exact: true }).click()
  await page.getByRole('heading', { name: 'Estamos adaptando tu sistema', exact: true }).waitFor()
  await page.getByRole('heading', { name: 'Conoce cómo funciona ControlShop', exact: true }).waitFor()
  for (let step = 0; step < 5; step += 1) await page.getByRole('button', { name: 'Siguiente', exact: true }).click()
  await page.getByRole('button', { name: 'Ver mi guía de primeros pasos', exact: true }).click()
  await page.getByRole('heading', { name: 'Primeros pasos', exact: true }).waitFor()
  await page.getByText('Registra una compra', { exact: true }).waitFor()
  await page.getByText('Registra una venta', { exact: true }).waitFor()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
  assert.ok(onboardingDraftCalls >= 6)
  assert.equal(onboardingCompletionBody.p_business_name, 'Variedades Luna')
  assert.equal(onboardingCompletionBody.p_template_key, 'general_store')
  assert.deepEqual(onboardingCompletionBody.p_fulfillment_methods, ['pickup', 'delivery'])
  assert.deepEqual(onboardingCompletionBody.p_categories, ['Abarrotes', 'Hogar', 'Cuidado personal', 'Zapatos'])
  assert.equal(businessProfile.onboarding_status, 'completed')
  await page.getByRole('link', { name: 'Compras', exact: true }).waitFor()
  assert.equal(await page.getByText(/\bPacas?\b/i).count(), 0)
  await page.goto(origin + '/')
  await page.getByRole('heading', { name: 'Vendiste hoy', exact: true }).waitFor()
  await page.goto(origin + '/primeros-pasos')
  await page.getByRole('link', { name: 'Ver la presentación otra vez', exact: true }).click()
  await page.getByRole('heading', { name: 'Conoce cómo funciona ControlShop', exact: true }).waitFor()
  await page.getByRole('button', { name: 'Saltar recorrido', exact: true }).click()
  await page.getByRole('heading', { name: 'Vendiste hoy', exact: true }).waitFor()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)

  await page.setViewportSize({ width: 768, height: 1024 })
  await page.goto(origin + '/recorrido-inicial')
  await page.getByRole('heading', { name: 'Conoce cómo funciona ControlShop', exact: true }).waitFor()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
  await page.goto(origin + '/primeros-pasos')
  await page.getByRole('heading', { name: 'Primeros pasos', exact: true }).waitFor()

  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)

  await page.setViewportSize({ width: 1024, height: 768 })
  await page.goto(origin + '/recorrido-inicial')
  await page.getByRole('heading', { name: 'Conoce cómo funciona ControlShop', exact: true }).waitFor()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
  console.log('OK: presentación y guía inicial se adaptan a móvil y tablet sin desplazamiento horizontal.')
  assert.deepEqual(errors, [])
  console.log('OK: cuenta nueva reanuda el asistente y crea categorías solo al confirmar la configuración.')

  const guest = await browser.newPage({ viewport: { width: 390, height: 844 } })
  await guest.route('https://paca-ui-test.supabase.co/**', async (route) => {
    const resource = new URL(route.request().url()).pathname.split('/').at(-1)
    const result = resource === 'activate-account'
      ? { invitation: { business_name: null, owner_name: 'Ana Pérez', username: 'ana.perez', legal_terms_version: LEGAL_TERMS_VERSION, privacy_version: PRIVACY_VERSION } }
      : []
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(result) })
  })
  await guest.goto(origin + '/bienvenida/' + 'AbCdEfGhIjKlMnOpQrSt-_')
  await guest.getByRole('heading', { name: 'Activa tu cuenta', exact: true }).waitFor()
  assert.equal(await guest.getByRole('img', { name: 'ControlShop', exact: true }).evaluate((image) => image.complete && image.naturalWidth > 0), true)
  await guest.getByText('Ana Pérez', { exact: true }).waitFor()
  await guest.getByLabel('Crea tu contraseña').waitFor()
  await guest.goto(origin + '/acceder')
  await guest.getByRole('heading', { name: 'ControlShop', exact: true }).waitFor()
  assert.equal(await guest.getByRole('img', { name: 'ControlShop', exact: true }).evaluate((image) => image.complete && image.naturalWidth > 0), true)
  // Teléfono: el saludo va sobre la tarjeta y la tarjeta dice "Inicia sesión".
  await guest.getByText('Bienvenido a', { exact: true }).waitFor()
  await guest.getByRole('heading', { name: 'Inicia sesión', exact: true }).waitFor()
  await guest.setViewportSize({ width: 1366, height: 860 })
  await guest.getByRole('heading', { name: 'Bienvenido de nuevo', exact: true }).waitFor()
  assert.equal(await guest.getByText('Bienvenido a', { exact: true }).isVisible(), false)
  assert.equal(await guest.getByRole('button', { name: /Crear.*cuenta/ }).count(), 0)
  await guest.close()
  console.log('OK: registro publico permanece cerrado aunque existan variables VITE antiguas.')

  // Modo por producto: crear un producto con 2 características y comprarlo por variante.
  const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
  const shot = async (name) => {
    if (!process.env.PACA_SHOT_DIR) return
    const original = page.viewportSize()
    for (const width of [360, 390, 768, 1366, 1920]) {
      await page.setViewportSize({ width, height: width < 700 ? 844 : 1000 })
      await page.waitForTimeout(150)
      assert.equal(await noOverflow(), true, name + ' sin desborde a ' + width)
      await page.screenshot({ path: process.env.PACA_SHOT_DIR + '/' + name + '-' + width + '.png', fullPage: true })
    }
    await page.setViewportSize(original)
  }
  await page.goto(origin + '/productos')
  await page.getByRole('heading', { name: 'Productos', exact: true }).waitFor()
  await page.getByText('Aún no tienes productos', { exact: true }).waitFor()
  await shot('productos-vacio')
  await page.getByRole('button', { name: /^Nuevo/ }).click()
  await page.waitForURL('**/productos/nuevo')
  await page.getByLabel('Nombre', { exact: true }).fill('Tenis deportivo')
  // Categoría nueva sin salir del formulario: queda elegida sola.
  await page.getByRole('combobox', { name: /^Categoría/ }).selectOption('__new__')
  await page.getByLabel('Nombre de la nueva categoría').fill('Calzado deportivo')
  await page.getByRole('button', { name: 'Agregar', exact: true }).click()
  const categorySelect = page.getByRole('combobox', { name: /^Categoría/ })
  for (let i = 0; i < 50 && await categorySelect.evaluate((el) => el.selectedOptions[0]?.textContent) !== 'Calzado deportivo'; i++) await page.waitForTimeout(100)
  assert.equal(await categorySelect.evaluate((el) => el.selectedOptions[0]?.textContent), 'Calzado deportivo')
  assert.ok(extraCategories.some((category) => category.name === 'Calzado deportivo'), 'se creó la categoría')
  await page.getByRole('combobox', { name: /^Categoría/ }).selectOption('category-1')
  await page.getByLabel('Precio de venta').fill('900')
  await page.getByRole('button', { name: 'Talla', exact: true }).click()
  await page.getByRole('button', { name: 'Color', exact: true }).click()
  assert.equal(await page.getByRole('button', { name: 'Material', exact: true }).isDisabled(), true, 'máximo 2 características')
  await page.getByLabel(/Valores de talla/).fill('38, 39')
  await page.getByLabel(/Valores de color/).fill('Negro, Blanco')
  await page.getByText('4 variantes', { exact: true }).waitFor()
  await page.getByLabel('Marca (opcional)').fill('Andes')
  await page.getByText(/Opcional: precio distinto/).click()
  await page.getByLabel('Código de barras de 38 · Blanco').fill('7500000000001')
  assert.equal(await noOverflow(), true)
  await shot('producto-formulario')
  await page.getByRole('button', { name: 'Guardar producto', exact: true }).click()
  await page.getByRole('button', { name: /Tenis deportivo/ }).waitFor()
  assert.equal(variantRows.length, 4)
  assert.deepEqual(productRows[0].attributes, [{ key: 'size' }, { key: 'color' }])
  assert.equal(productRows[0].brand, 'Andes')
  assert.equal(variantRows.find((row) => row.value_1 === '38' && row.value_2 === 'Blanco').barcode, '7500000000001')
  await page.getByPlaceholder('Buscar por nombre, marca o código').fill('andes')
  await page.getByRole('button', { name: /Tenis deportivo/ }).waitFor()
  await page.getByPlaceholder('Buscar por nombre, marca o código').fill('')
  await shot('productos-lista')

  await page.goto(origin + '/pacas/nueva')
  await page.getByRole('radio', { name: /^Por producto/ }).click()
  await page.getByPlaceholder('Nombre, marca o código').fill('tenis')
  await page.getByRole('button', { name: /Tenis deportivo/ }).click()
  await page.getByLabel('Misma cantidad').fill('2')
  await page.getByLabel('Mismo costo').fill('100')
  await page.getByRole('button', { name: 'Aplicar a todas', exact: true }).click()
  await page.getByLabel('Transporte').fill('80')
  await page.getByRole('button', { name: 'Agregar vencimiento' }).first().click()
  await page.getByLabel('Vencimiento de 38 · Negro').fill('2027-03-31')
  await page.getByText('C$880', { exact: true }).first().waitFor()
  assert.equal(await noOverflow(), true)
  await shot('compra-por-producto')
  await page.locator('form button[type="submit"]').click()
  await page.getByText('Registro completado', { exact: true }).waitFor()
  assert.equal(productPurchaseBody.p_lines.length, 4)
  assert.deepEqual(productPurchaseBody.p_lines[0], { product_variant_id: 'product-0-v0', quantity: 2, unit_cost: 100, expires_on: '2027-03-31' })
  assert.equal(productPurchaseBody.p_lines[1].expires_on, null)
  assert.equal(productPurchaseBody.p_transport_cost, 80)
  assert.deepEqual(errors, [])
  console.log('OK: crea un producto con talla y color (4 variantes) y registra una compra por producto.')

  // Venta por producto: elige producto y variante, propone su precio y envía la variante.
  await page.goto(origin + '/ventas/nueva')
  await page.getByRole('radio', { name: /^Por producto/ }).first().click()
  await page.getByRole('combobox', { name: 'Producto' }).selectOption({ label: 'Tenis deportivo · 8 disponibles' })
  await page.getByRole('combobox', { name: 'Variante' }).selectOption({ label: '38 · Blanco · 2 disponibles' })
  assert.equal(await page.getByLabel(/^Precio por/).first().inputValue(), '900')
  await page.getByText('Sugerido', { exact: false }).first().waitFor()
  assert.equal(await noOverflow(), true)
  await shot('venta-por-producto')
  await page.getByRole('button', { name: 'Registrar pedido', exact: true }).click()
  await page.getByText('Pedido registrado', { exact: true }).waitFor()
  assert.deepEqual(saleRegistrationBody.p_items, [{ product_variant_id: 'product-0-v1', price_lines: [{ quantity: 1, unit_price: 900 }] }])
  // Corregir la compra por producto: no deja bajar de lo vendido.
  await page.goto(origin + '/pacas/units-bale/editar')
  await page.getByRole('heading', { name: 'Productos de la compra', exact: true }).waitFor()
  assert.equal(await page.getByLabel('Cantidad de 38 · Negro').inputValue(), '2')
  await shot('editar-compra-por-producto')
  assert.deepEqual(errors, [])
  console.log('OK: vende por producto y variante con su precio y abre la corrección de la compra por producto.')

  // Venta rápida: el código de barras (lector que teclea + Enter) suma la variante; repetirlo suma 1.
  await page.goto(origin + '/ventas/nueva')
  const quick = page.getByLabel('Agregar producto rápido')
  await quick.fill('7500000000001')
  await quick.press('Enter')
  await page.getByText('+1 Tenis deportivo · 38 · Blanco', { exact: true }).waitFor()
  await quick.fill('7500000000001')
  await quick.press('Enter')
  await quick.fill('tenis 39')
  await page.getByRole('button', { name: /Tenis deportivo · 39 · Negro/ }).click()
  assert.equal(await noOverflow(), true)
  await shot('venta-rapida')
  await page.getByRole('button', { name: 'Registrar pedido', exact: true }).click()
  await page.getByText('Pedido registrado', { exact: true }).waitFor()
  assert.deepEqual(saleRegistrationBody.p_items, [
    { product_variant_id: 'product-0-v1', price_lines: [{ quantity: 2, unit_price: 900 }] },
    { product_variant_id: 'product-0-v2', price_lines: [{ quantity: 1, unit_price: 900 }] },
  ])
  assert.deepEqual(errors, [])
  console.log('OK: venta rápida por código de barras y búsqueda, con +1 al repetir.')

  // Cargar productos desde CSV: vista previa con errores por fila, luego guarda todo junto.
  await page.goto(origin + '/productos/importar')
  await page.getByRole('heading', { name: 'Cargar productos', exact: true }).waitFor()
  const csvWithError = 'Nombre;Marca;Categoría;Precio;Característica 1;Valor 1;Código de barras\nLabial;Bella;Maquillaje;120;Color;Rojo;111\nRubor;;Maquillaje;cero;;;\n'
  await page.locator('input[type="file"]').setInputFiles({ name: 'productos.csv', mimeType: 'text/csv', buffer: Buffer.from(csvWithError) })
  await page.getByText(/Fila 3:/).waitFor()
  assert.equal(await page.getByRole('button', { name: /^Guardar/ }).isDisabled(), true)
  await shot('importar-errores')
  const csvOk = '\ufeffNombre,Marca,Categoría,Precio,Característica 1,Valor 1,Código de barras\nLabial,Bella,Maquillaje,120,Color,Rojo,111222\nLabial,Bella,Maquillaje,120,Color,Rosa,111223\nEsmalte,,Uñas,80,,,\n'
  await page.locator('input[type="file"]').setInputFiles({ name: 'productos.csv', mimeType: 'text/csv', buffer: Buffer.from(csvOk) })
  await page.getByText('2 productos · 3 variantes · 3 filas', { exact: true }).waitFor()
  await shot('importar-vista-previa')
  await page.getByRole('button', { name: 'Guardar 2 productos', exact: true }).click()
  await page.getByText('Se guardaron 2 productos.', { exact: true }).waitFor()
  assert.deepEqual(importBody.p_products[0], { name: 'Labial', brand: 'Bella', category: 'Maquillaje', sale_price: 120, attributes: [{ key: 'color' }], variants: [
    { value_1: 'Rojo', value_2: null, sale_price: null, sku: null, barcode: '111222' },
    { value_1: 'Rosa', value_2: null, sale_price: null, sku: null, barcode: '111223' },
  ] })
  assert.deepEqual(errors, [])
  console.log('OK: carga productos desde CSV con vista previa y errores por fila.')

  await page.goto(origin + '/admin')
  await page.getByRole('heading', { name: 'Esta pantalla no existe', exact: true }).waitFor()
  assert.equal(await page.getByRole('heading', { name: 'Panel admin', exact: true }).count(), 0)

  accountRole = 'admin'
  await page.reload()
  await page.getByRole('heading', { name: 'Esta es una cuenta administrativa', exact: true }).waitFor()
  await page.waitForTimeout(500)
  assert.equal(new URL(page.url()).origin, origin, 'una cuenta interna no debe redirigirse automáticamente')
  await page.getByRole('button', { name: 'Cerrar sesión y entrar con otra cuenta', exact: true }).waitFor()
  await page.getByRole('link', { name: 'Abrir portal administrativo', exact: true }).click()
  await page.waitForURL('https://admin-ui-test.example/')
  await page.getByRole('heading', { name: 'Portal administrativo separado', exact: true }).waitFor()
  assert.deepEqual(errors, [])
  console.log('OK: la app comercial no contiene /admin y una cuenta interna elige si abrir el portal, sin redirección automática.')
} finally {
  await browser?.close()
  server.kill()
}

// Capturas de la hoja en pantalla y en impresión (solo con SHOT_DIR).
async function shootSheet(page, name) {
  const viewport = page.viewportSize()
  for (const [label, size] of [['telefono', { width: 390, height: 844 }], ['escritorio', { width: 1440, height: 900 }]]) {
    await page.setViewportSize(size)
    await page.waitForTimeout(300)
    await page.screenshot({ path: `${process.env.SHOT_DIR}/${name}-${label}.png`, fullPage: true })
    await page.emulateMedia({ media: 'print' })
    await page.screenshot({ path: `${process.env.SHOT_DIR}/${name}-${label}-impresion.png`, fullPage: true })
    await page.emulateMedia({ media: 'screen' })
  }
  await page.setViewportSize(viewport)
}
