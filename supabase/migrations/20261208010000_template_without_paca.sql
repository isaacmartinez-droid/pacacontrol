-- La plantilla de lotes deja de llamar "Paca" a las compras: ControlShop es
-- para cualquier negocio de reventa. También corrige a los negocios que tenían
-- la palabra de la plantilla sin cambiarla (no toca palabras personalizadas).
update public.business_templates
set name = 'Venta por lotes',
    description = 'Para negocios que compran lotes o bultos de piezas mezcladas para revender.',
    config = jsonb_set(jsonb_set(config, '{vocabulary,purchaseSingular}', '"Compra"'), '{vocabulary,purchasePlural}', '"Compras"')
where template_key = 'legacy_bales';

update public.business_profiles
set vocabulary = vocabulary || '{"purchaseSingular":"Compra","purchasePlural":"Compras"}'::jsonb
where vocabulary ->> 'purchaseSingular' = 'Paca' and vocabulary ->> 'purchasePlural' = 'Pacas';
