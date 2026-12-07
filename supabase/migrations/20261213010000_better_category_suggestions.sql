-- Sugerencias de categorías como las organiza de verdad cada tipo de negocio.
-- Solo son sugerencias del asistente: no cambian categorías ya creadas.
update public.business_templates t
set config = jsonb_set(t.config, '{suggested_categories}', s.categories)
from (values
  ('legacy_bales', '["Blusas","Pantalones","Vestidos","Ropa de niño","Calzado","Carteras"]'::jsonb),
  ('general_store', '["Abarrotes","Bebidas","Snacks","Limpieza","Higiene personal","Hogar"]'::jsonb),
  ('clothing_footwear', '["Blusas","Pantalones","Vestidos","Ropa de niño","Calzado","Accesorios"]'::jsonb),
  ('beauty_accessories', '["Maquillaje","Cuidado de la piel","Cabello","Perfumes","Uñas","Accesorios"]'::jsonb),
  ('social_catalog', '["Ropa","Calzado","Accesorios","Belleza","Hogar","Por encargo"]'::jsonb)
) as s(template_key, categories)
where t.template_key = s.template_key;
