CREATE TABLE `widget_geraete` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`name` text DEFAULT '' NOT NULL,
	`token_hash` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`last_used_at` text,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `widget_geraete_token_hash_unique` ON `widget_geraete` (`token_hash`);--> statement-breakpoint
CREATE INDEX `widget_geraete_user_id_idx` ON `widget_geraete` (`user_id`);