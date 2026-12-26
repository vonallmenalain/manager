CREATE TABLE `ki_aktionen` (
	`id` text PRIMARY KEY NOT NULL,
	`gespraech_id` text NOT NULL,
	`nr` integer NOT NULL,
	`werkzeug` text NOT NULL,
	`eingabe` text NOT NULL,
	`titel` text NOT NULL,
	`zeilen` text DEFAULT '[]' NOT NULL,
	`status` text DEFAULT 'offen' NOT NULL,
	`meldung` text,
	`kennung` text,
	`pfad` text,
	`betrifft` text DEFAULT '[]' NOT NULL,
	`rueckgaengig` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`gespraech_id`) REFERENCES `ki_gespraeche`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ki_aktionen_nr_idx` ON `ki_aktionen` (`gespraech_id`,`nr`);--> statement-breakpoint
CREATE TABLE `ki_dateien` (
	`id` text PRIMARY KEY NOT NULL,
	`gespraech_id` text NOT NULL,
	`nr` integer NOT NULL,
	`name` text NOT NULL,
	`mime_type` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`sha256` text NOT NULL,
	`bilder` integer DEFAULT 0 NOT NULL,
	`tokens` integer,
	`frage_id` text,
	`document_id` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`gespraech_id`) REFERENCES `ki_gespraeche`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`document_id`) REFERENCES `documents`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ki_dateien_nr_idx` ON `ki_dateien` (`gespraech_id`,`nr`);--> statement-breakpoint
CREATE TABLE `ki_einstellungen` (
	`id` integer PRIMARY KEY NOT NULL,
	`schluessel` text,
	`aus_grund` text,
	`aus_meldung` text,
	`aus_seit` text,
	`updated_by` text,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`updated_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE TABLE `ki_gespraeche` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`nachrichten` text DEFAULT '[]' NOT NULL,
	`verlauf` text DEFAULT '[]' NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ki_gespraeche_user_id_unique` ON `ki_gespraeche` (`user_id`);--> statement-breakpoint
CREATE TABLE `ki_verbrauch` (
	`monat` text PRIMARY KEY NOT NULL,
	`mikro_dollar` integer DEFAULT 0 NOT NULL
);
