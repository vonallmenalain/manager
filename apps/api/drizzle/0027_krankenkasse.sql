CREATE TABLE `donation_health_insurance_credits` (
	`donation_id` text NOT NULL,
	`year` integer NOT NULL,
	`amount_cents` integer NOT NULL,
	PRIMARY KEY(`donation_id`, `year`),
	FOREIGN KEY (`donation_id`) REFERENCES `donations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `health_insurance_entries` (
	`id` text PRIMARY KEY NOT NULL,
	`year` integer NOT NULL,
	`label` text DEFAULT '' NOT NULL,
	`amount_cents` integer NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`updated_by` text,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`updated_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `health_insurance_entries_year_idx` ON `health_insurance_entries` (`year`);--> statement-breakpoint
ALTER TABLE `donations` ADD `health_insurance_applied_cents` integer DEFAULT 0 NOT NULL;