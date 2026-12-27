-- Staff logins. users.role stays 'owner' or 'staff'; users.job says which kind of staff.
-- perms holds only what the owner changed from the job's standard, for example {"bills.edit":0}.
ALTER TABLE users ADD COLUMN job TEXT NOT NULL DEFAULT 'accounts' CHECK (job IN ('manager','orders','stores','accounts','delivery'));
ALTER TABLE users ADD COLUMN perms TEXT NOT NULL DEFAULT '{}';
ALTER TABLE users ADD COLUMN phone TEXT NOT NULL DEFAULT '';
-- For delivery people: company staff, a third party, or someone tied to the company.
ALTER TABLE users ADD COLUMN works_for TEXT NOT NULL DEFAULT 'company' CHECK (works_for IN ('company','third','tied'));
ALTER TABLE audit ADD COLUMN user_id TEXT;
CREATE INDEX audit_user ON audit(user_id, at);
CREATE INDEX audit_at ON audit(at);
