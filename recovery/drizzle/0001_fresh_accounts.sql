CREATE TABLE members (
  id TEXT PRIMARY KEY NOT NULL,
  number TEXT UNIQUE CHECK(length(number)=6 AND number NOT GLOB '*[^0-9]*'),
  username TEXT UNIQUE NOT NULL,
  email_tag TEXT UNIQUE NOT NULL,
  cpf_tag TEXT UNIQUE,
  sealed TEXT NOT NULL,
  salt TEXT NOT NULL,
  pass TEXT NOT NULL,
  pin TEXT,
  state TEXT NOT NULL CHECK(state IN ('owner','pending','approved','rejected')),
  created TEXT NOT NULL,
  request_tag TEXT UNIQUE NOT NULL,
  fingerprint TEXT NOT NULL,
  CHECK ((state='owner' AND username='admin' AND number IS NULL AND pin IS NULL AND cpf_tag IS NULL)
    OR (state<>'owner' AND username<>'admin' AND number IS NOT NULL AND cpf_tag IS NOT NULL AND pin IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE evidence (
  member TEXT NOT NULL REFERENCES members(id),
  kind TEXT NOT NULL CHECK(kind IN ('documentFront','documentBack','face')),
  ciphertext BLOB NOT NULL,
  PRIMARY KEY(member,kind)
);
--> statement-breakpoint
CREATE TABLE logins (
  digest TEXT PRIMARY KEY NOT NULL,
  member TEXT NOT NULL REFERENCES members(id),
  expires INTEGER NOT NULL,
  touched INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX logins_member ON logins(member);
--> statement-breakpoint
CREATE INDEX logins_expiry ON logins(expires);
--> statement-breakpoint
CREATE TABLE throttle (
  subject TEXT PRIMARY KEY NOT NULL,
  expires INTEGER NOT NULL,
  attempts INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX throttle_expiry ON throttle(expires);
--> statement-breakpoint
CREATE TABLE reviews (
  member TEXT PRIMARY KEY NOT NULL REFERENCES members(id),
  actor TEXT NOT NULL REFERENCES members(id),
  decision TEXT NOT NULL CHECK(decision IN ('approved','rejected')),
  reason TEXT NOT NULL,
  created TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE movements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reference TEXT UNIQUE NOT NULL,
  payer TEXT NOT NULL REFERENCES members(id),
  receiver TEXT NOT NULL REFERENCES members(id),
  cents INTEGER NOT NULL CHECK(typeof(cents)='integer' AND cents BETWEEN 1 AND 999999999),
  created TEXT NOT NULL,
  CHECK(payer<>receiver)
);
--> statement-breakpoint
CREATE INDEX movements_out ON movements(payer,id);
--> statement-breakpoint
CREATE INDEX movements_in ON movements(receiver,id);
