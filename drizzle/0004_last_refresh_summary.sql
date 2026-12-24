CREATE TABLE `last_refresh` (
	`id` integer PRIMARY KEY NOT NULL,
	`status` text NOT NULL,
	`finished_at` integer NOT NULL,
	`added` integer DEFAULT 0 NOT NULL,
	`updated` integer DEFAULT 0 NOT NULL,
	`archived` integer DEFAULT 0 NOT NULL,
	`new_deals` text DEFAULT '[]' NOT NULL,
	`search_provider` text,
	`provider_error` text
);
--> statement-breakpoint
CREATE TABLE `refresh_progress` (
	`id` integer PRIMARY KEY NOT NULL,
	`active` integer DEFAULT 0 NOT NULL,
	`stage` text DEFAULT 'searching' NOT NULL,
	`done` integer DEFAULT 0 NOT NULL,
	`total` integer DEFAULT 0 NOT NULL,
	`percent` integer DEFAULT 0 NOT NULL,
	`started_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
