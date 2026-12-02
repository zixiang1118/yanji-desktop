CREATE TABLE `literature_provider_lease` (
	`id` text PRIMARY KEY NOT NULL,
	`token` text,
	`lease_until` integer DEFAULT 0 NOT NULL,
	`next_start_at` integer DEFAULT 0 NOT NULL
);
