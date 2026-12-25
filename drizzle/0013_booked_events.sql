-- The events that whoever asks has booked, also if that booking was cancelled.
-- SECURITY DEFINER, so that the policy on events can use it: the ones on
-- event_sessions look at events, and Postgres refuses policies that go in circles.
CREATE FUNCTION app.booked_event_ids() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT s.event_id
  FROM public.bookings b
  JOIN public.event_sessions s ON s.store_id = b.store_id AND s.id = b.session_id
  WHERE b.store_id = app.current_store_id()
    AND b.account_id = app.current_account_id()
$$;
