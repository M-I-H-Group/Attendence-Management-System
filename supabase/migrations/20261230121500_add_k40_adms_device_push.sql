ALTER TABLE public.device_configs
  ADD COLUMN IF NOT EXISTS device_serial text,
  ADD COLUMN IF NOT EXISTS adms_enabled integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS adms_last_seen_at timestamptz,
  ADD COLUMN IF NOT EXISTS adms_last_attendance_at timestamptz,
  ADD COLUMN IF NOT EXISTS adms_last_event_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS adms_last_error text;

CREATE UNIQUE INDEX IF NOT EXISTS idx_device_configs_serial
  ON public.device_configs(device_serial)
  WHERE device_serial IS NOT NULL AND btrim(device_serial) <> '';

CREATE INDEX IF NOT EXISTS idx_attendance_device_check_time
  ON public.attendance_records(device_id, check_time DESC);

CREATE INDEX IF NOT EXISTS idx_raw_device_events_unmatched
  ON public.raw_device_events(device_id, ingest_status, normalized_check_time DESC);

ALTER TABLE public.device_configs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.device_configs FROM anon, authenticated;
GRANT ALL ON TABLE public.device_configs TO service_role;

ALTER TABLE public.raw_device_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.raw_device_events FROM anon, authenticated;
GRANT ALL ON TABLE public.raw_device_events TO service_role;
