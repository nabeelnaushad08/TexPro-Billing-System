-- Campaigns: messages, flyers and price lists sent by WhatsApp or email, now, later or again and again.
CREATE TABLE contact_lists (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));
CREATE TABLE contacts (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(12)))), list_id TEXT NOT NULL REFERENCES contact_lists(id) ON DELETE CASCADE,
  name TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '',
  UNIQUE (list_id, phone, email), CHECK (phone <> '' OR email <> '')
);
-- Nobody whose number or email is here is ever sent a campaign, whichever list they are on.
CREATE TABLE opt_outs (address TEXT PRIMARY KEY, how TEXT NOT NULL CHECK (how IN ('person','owner')), at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));
CREATE TABLE media (id TEXT PRIMARY KEY, mime TEXT NOT NULL, data TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));
-- WhatsApp only sends wording that Meta has approved. The same wording is approved once and used again.
CREATE TABLE wa_templates (
  name TEXT PRIMARY KEY, lang TEXT NOT NULL, state TEXT NOT NULL CHECK (state IN ('new','pending','approved','rejected')),
  spec TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', checked_at INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE campaigns (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('draft','scheduled','stopped','done')),
  audience TEXT NOT NULL, whatsapp INTEGER NOT NULL, email INTEGER NOT NULL, by_hand INTEGER NOT NULL DEFAULT 0,
  subject TEXT NOT NULL DEFAULT '', message TEXT NOT NULL DEFAULT '', media_id TEXT REFERENCES media(id),
  prices TEXT NOT NULL DEFAULT 'none' CHECK (prices IN ('none','selling','cost')), products TEXT NOT NULL DEFAULT '[]',
  send_at INTEGER, repeat TEXT NOT NULL DEFAULT 'none' CHECK (repeat IN ('none','weekly','monthly')), anchor_day INTEGER NOT NULL DEFAULT 1,
  wa_template TEXT REFERENCES wa_templates(name), origin TEXT NOT NULL DEFAULT '', problem TEXT NOT NULL DEFAULT '', version INTEGER NOT NULL DEFAULT 1,
  created_by TEXT REFERENCES users(id), created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  -- Cost prices go out once, on purpose, and never on a repeating schedule.
  CHECK (prices <> 'cost' OR repeat = 'none')
);
CREATE INDEX campaigns_due ON campaigns(status, send_at);
-- What was sent on one occasion, kept exactly as it was.
CREATE TABLE campaign_runs (
  id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL REFERENCES campaigns(id), at INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('sending','stopped','done')), content TEXT NOT NULL, wa_template TEXT, problem TEXT NOT NULL DEFAULT '',
  retry_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX campaign_runs_campaign ON campaign_runs(campaign_id, at);
CREATE INDEX campaign_runs_status ON campaign_runs(status);
-- The id is also the private link in that person's message.
CREATE TABLE campaign_sends (
  id TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES campaign_runs(id), channel TEXT NOT NULL CHECK (channel IN ('whatsapp','email')),
  person TEXT NOT NULL, name TEXT NOT NULL, address TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued','hand','sending','sent','delivered','read','failed','skipped')),
  error TEXT NOT NULL DEFAULT '', provider_id TEXT, at INTEGER,
  UNIQUE (run_id, channel, address)
);
CREATE INDEX campaign_sends_queue ON campaign_sends(status, channel);
CREATE INDEX campaign_sends_provider ON campaign_sends(provider_id) WHERE provider_id IS NOT NULL;
CREATE INDEX campaign_sends_day ON campaign_sends(channel, at);
