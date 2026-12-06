-- Products that existed before 0006 all got regulated = 'none'. Set the type
-- from the category (as an import would), and keep vapes off the site until
-- an import marks them FDA-authorized with a country of manufacture.
UPDATE `products` SET `regulated` = 'ends' WHERE `regulated` = 'none' AND `category_id` IN ('vapes', 'refills');--> statement-breakpoint
UPDATE `products` SET `regulated` = 'tobacco' WHERE `regulated` = 'none' AND (`category_id` = 'premium-cigars' OR lower(`name`) LIKE '%shisha%');--> statement-breakpoint
UPDATE `products` SET `regulated` = 'hemp' WHERE `regulated` = 'none' AND `category_id` = 'botanicals';--> statement-breakpoint
UPDATE `products` SET `status` = 'hidden', `compliance_note` = 'Not marked as FDA-authorized (FDA says only authorized e-cigarettes may be sold).' WHERE `regulated` = 'ends' AND `status` = 'active' AND (`fda_authorized` IS NOT 1 OR `made_in` IS NULL);
