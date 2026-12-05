DROP INDEX `notifications_order_kind_unique`;--> statement-breakpoint
ALTER TABLE `notifications` ADD `channel` text DEFAULT 'sms' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `notifications_order_kind_channel_unique` ON `notifications` (`order_id`,`kind`,`channel`);