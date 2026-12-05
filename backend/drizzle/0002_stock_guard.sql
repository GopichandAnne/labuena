-- Refuses an order line that would reserve more units than are in stock.
-- Stock is only checked for products whose stock is tracked (not NULL). Units
-- in open orders (pending_payment, placed, ready) count as reserved. Because
-- this runs inside the same D1 batch as the order insert, an order either
-- reserves everything it asks for or isn't created at all.
CREATE TRIGGER `order_items_stock_guard`
BEFORE INSERT ON `order_items`
WHEN (SELECT `stock` FROM `products` WHERE `sku` = NEW.`sku`) IS NOT NULL
  AND (SELECT `stock` FROM `products` WHERE `sku` = NEW.`sku`)
    - (SELECT COALESCE(SUM(oi.`quantity`), 0)
         FROM `order_items` oi JOIN `orders` o ON o.`id` = oi.`order_id`
        WHERE oi.`sku` = NEW.`sku` AND o.`status` IN ('pending_payment', 'placed', 'ready'))
    - NEW.`quantity` < 0
BEGIN
  SELECT RAISE(ABORT, 'insufficient_stock');
END;
