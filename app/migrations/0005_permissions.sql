-- Per-user permissions for staff (PYS-27). NULL means the default set (see PERMS in worker/index.js).
-- The owner always has every permission; staff never see cost, supplier, purchases or profit whatever is ticked.
ALTER TABLE users ADD COLUMN perms TEXT;
