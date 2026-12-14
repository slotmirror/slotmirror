-- Event writes through the API (`create_event`, `update_event`, `delete_event`).
--
-- `calendars.events_write`: 1 if the account's owner opened this calendar for event writes on the
-- calendars page. Only a calendar with `can_edit = 1` can be opened, and no API call sets it. The
-- default 0 keeps every existing calendar closed.
ALTER TABLE calendars ADD COLUMN events_write INTEGER NOT NULL DEFAULT 0 CHECK (events_write IN (0, 1));

-- The user's event writes on `event_writes_day` (UTC, YYYY-MM-DD), against the daily cap. The row is
-- the user's `api_usage` row, which every API call writes before it runs. NULL: no write yet.
ALTER TABLE api_usage ADD COLUMN event_writes INTEGER NOT NULL DEFAULT 0;
ALTER TABLE api_usage ADD COLUMN event_writes_day TEXT;
