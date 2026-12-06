-- Código de compra genérico (C-0001) en lugar de PAC-0001: ControlShop sirve
-- para cualquier negocio que compra para revender, no solo pacas.
-- Recalcula también los códigos de las compras existentes.
alter table public.bales
  alter column code set expression as ('C-' || lpad(bale_number::text, 4, '0'));
