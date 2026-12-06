ALTER TABLE `order_items` ADD `brand` text;--> statement-breakpoint
ALTER TABLE `order_items` ADD `regulated` text DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE `orders` ADD `handover` text;--> statement-breakpoint
ALTER TABLE `products` ADD `regulated` text DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE `products` ADD `fda_authorized` integer;--> statement-breakpoint
ALTER TABLE `products` ADD `made_in` text;--> statement-breakpoint
ALTER TABLE `products` ADD `compliance_note` text;