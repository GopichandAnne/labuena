CREATE TABLE `inventory_syncs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`file_name` text NOT NULL,
	`mode` text NOT NULL,
	`row_count` integer NOT NULL,
	`added` integer NOT NULL,
	`updated` integer NOT NULL,
	`hidden` integer NOT NULL,
	`unchanged` integer NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE TABLE `products` (
	`sku` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`category_id` text NOT NULL,
	`brand` text,
	`description` text,
	`price_cents` integer,
	`stock` integer,
	`status` text DEFAULT 'active' NOT NULL,
	`image_ref` text,
	`image` text,
	`tags` text DEFAULT '[]' NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE INDEX `products_status_sort_idx` ON `products` (`status`,`sort_order`);--> statement-breakpoint
CREATE INDEX `products_category_idx` ON `products` (`category_id`);