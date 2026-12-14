-- The time of the user's last sync request through the API (`trigger_sync`, `POST /api/v1/sync`),
-- ISO 8601 UTC. A request passes only if this is at least one minute old. NULL: no request yet.
-- The row is the user's `api_usage` row, which every API call writes before it runs.
ALTER TABLE api_usage ADD COLUMN sync_requested_at TEXT;
