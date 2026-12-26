DROP INDEX `ki_gespraeche_user_id_unique`;--> statement-breakpoint
ALTER TABLE `ki_gespraeche` ADD `bereich` text DEFAULT 'manager' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `ki_gespraeche_platz_idx` ON `ki_gespraeche` (`user_id`,`bereich`);--> statement-breakpoint
ALTER TABLE `ki_dateien` ADD `bereich` text DEFAULT 'manager' NOT NULL;