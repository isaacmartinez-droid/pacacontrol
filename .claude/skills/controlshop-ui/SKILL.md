---
name: controlshop-ui
description: Reglas de diseño y verificación visual obligatoria para cualquier pantalla de ControlShop (app comercial en src/ o portal en admin/). Úsala antes de crear, rediseñar o ajustar una pantalla, un componente o estilos, y antes de decir que un cambio visual está listo.
---

# ControlShop UI

Fuente de verdad del diseño: el sistema de diseño publicado en
https://claude.ai/artifact/ReDJLE4UFetGkqshYoDf2Y (manual, tokens y componentes).
Para criterio estético general, la skill `frontend-design`. Lo de aquí manda
sobre ambas cuando choquen, porque refleja decisiones ya tomadas con el dueño.

## Usuarios y contexto

Vendedores pequeños (zapatos, ropa, bolsos, cosméticos, tienda general) en
Nicaragua, casi siempre desde el **teléfono**, con una mano y entre clientes.
Diseña primero para 360–390 px de ancho; la computadora es la adaptación.

## Tokens

Usa los colores `cs-*` definidos en `src/index.css` (`bg-cs-canvas`,
`text-cs-ink`, `text-cs-muted`, `bg-cs-panel`, `bg-cs-accent`,
`bg-cs-accent-soft`, `text-cs-danger`, etc.) y `shadow-cs-card`. Los `brand-*`
son del diseño anterior: no los uses en pantallas rediseñadas.

- `accent` (turquesa) solo para la acción principal; uno por pantalla.
- `panel` (azul marino) para la única tarjeta protagonista.
- Texto mínimo 12 px; cifras con `tabular-nums`; controles de al menos 48 px.
- Estados siempre con palabra, nunca solo color. Negativos: `−C$6,700 · Pérdida`.
- Fuente Manrope (ya cargada). Íconos de `lucide-react`. Sin emojis.

## Composición en teléfono (lo que más falla)

- Una pantalla con poco contenido (acceso, activación, confirmaciones, estados
  vacíos) ocupa `min-h-dvh` y **centra su contenido vertical y
  horizontalmente**. Logo y títulos centrados; formularios a todo el ancho.
- Márgenes laterales iguales a ambos lados (16–24 px). Nada pegado a un borde
  mientras sobra medio pantalla al otro.
- Respeta zonas seguras: `env(safe-area-inset-*)` arriba y abajo.
- La información secundaria (beneficios, explicaciones, ilustraciones) **no se
  muestra en teléfono ni tablet** salvo que la persona la pida; en computadora
  puede ir en una columna aparte.
- Acciones principales abajo o al alcance del pulgar; la barra inferior no tapa
  la última fila (deja `nav-height` + 32 px).
- Nunca desplazamiento horizontal.
- Las imágenes del logo traen margen transparente: verifica su alineación
  visual, no solo la del contenedor.

## Textos

- Español de Nicaragua, trato de tú, frases cortas, verbos claros.
- **No inventes, no asumas, no exageres.** Antes de prometer una función en un
  texto, confirma en el código que existe. Hoy no existen: funcionamiento
  sin internet, notificaciones probadas en teléfonos, importar desde .xlsx
  (solo CSV).
- Sin párrafos explicativos fijos; la ayuda va detrás de un ícono.

## Inventario

Dos modos por compra: lote (categorías) o por producto. Producto: marca
opcional, 0 a 2 características (talla, color, presentación, material o una
personalizada), máximo 50 variantes, precio por variante opcional, código
propio y código de barras por variante, vencimiento opcional por renglón de
compra (se vende primero lo que vence antes). Peso fraccionado, series y kits
son módulos futuros.

## Verificación obligatoria antes de reportar

No digas que un cambio visual está listo sin hacer esto:

1. Con el servidor de staging encendido (`npm run dev:staging`, puerto 5174;
   portal `npm run dev:admin:staging`, 5175), ejecuta:

   ```sh
   node .claude/skills/controlshop-ui/scripts/capturar.mjs ruta <carpeta-salida> [http://127.0.0.1:5174]
   ```

   La ruta va sin barra inicial (`acceder`, no `/acceder`). Captura 360×640, 390×844, 768×1024, 1180×820 (laptop: menú lateral reducido a íconos, de 1024 a 1279 px) y 1366×860 e imprime por tamaño:
   desplazamiento horizontal, márgenes izquierdo y derecho del contenido
   principal y si cabe en la primera pantalla. Para pantallas que requieren
   sesión, usa la simulación de `tests/business-ui.smoke.mjs` o
   `tests/admin-ui.smoke.mjs`.
2. **Mira las capturas** (Read sobre cada PNG). Revisa: centrado, márgenes
   simétricos, jerarquía (una cifra o acción protagonista), espacio vacío
   desproporcionado, textos cortados, contraste.
3. Corrige y repite hasta que el teléfono se vea como una app, no como una
   página de escritorio encogida.
4. Ejecuta `npm run test:ui` y `npm run build`.
5. Al reportar, di en qué tamaños lo revisaste.
