ALTER TABLE `products` ADD `out_of_stock` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `products` ADD `gallery` text DEFAULT '[]' NOT NULL;