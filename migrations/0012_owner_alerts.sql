-- Business reminders sent by themselves to the owners' own WhatsApp numbers. Who gets what, and when, is in settings under 'owner_alerts'.
-- One line for each message to each number. It is marked "sending" before it goes, so it can never go twice.
CREATE TABLE alert_sends (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('one','list','day','test')), name TEXT NOT NULL, phone TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '',
  -- How it went: 'text' and 'template' are WhatsApp. Empty until it has gone.
  via TEXT NOT NULL DEFAULT '',
  template TEXT NOT NULL, params TEXT NOT NULL, link TEXT NOT NULL, text TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued','sending','sent','delivered','read','failed','skipped')),
  error TEXT NOT NULL DEFAULT '', provider_id TEXT, created INTEGER NOT NULL, at INTEGER, retry_at INTEGER NOT NULL DEFAULT 0, expires INTEGER NOT NULL
);
CREATE INDEX alert_sends_status ON alert_sends(status, created);
CREATE INDEX alert_sends_created ON alert_sends(created);
CREATE INDEX alert_sends_phone ON alert_sends(phone, created);
CREATE INDEX alert_sends_provider ON alert_sends(provider_id) WHERE provider_id IS NOT NULL;
-- When each owner last wrote to the business number. For 24 hours after that, answering is inside Meta's free messages.
CREATE TABLE alert_windows (phone TEXT PRIMARY KEY, at INTEGER NOT NULL);
-- What the owners have been told already. A reminder is told again only after it has been gone for most of a day.
CREATE TABLE alert_told (key TEXT PRIMARY KEY, at INTEGER NOT NULL, gone_at INTEGER);
-- What Meta counts the wording as. It decides the price.
ALTER TABLE wa_templates ADD COLUMN category TEXT NOT NULL DEFAULT '';
