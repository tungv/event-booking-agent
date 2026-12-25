-- Every store brings its own Shopify app from here on. Tokens belong to the app that
-- asked for them, and until now that was one app for all stores. Nothing can renew
-- those any more, so whoever has some connects again. The next migration needs an
-- empty table too, because it adds the app to it.
UPDATE shopify_connections SET status = 'disconnected';--> statement-breakpoint
DELETE FROM shopify_tokens;
