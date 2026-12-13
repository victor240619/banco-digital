CREATE TABLE imports (
  digest TEXT PRIMARY KEY NOT NULL CHECK(length(digest)=64),
  source_revision INTEGER NOT NULL CHECK(source_revision>0),
  captured_at TEXT NOT NULL,
  expected_accounts INTEGER NOT NULL CHECK(expected_accounts>0),
  expected_entries INTEGER NOT NULL CHECK(expected_entries>=0)
);
--> statement-breakpoint
CREATE TABLE accounts (
  number TEXT PRIMARY KEY NOT NULL CHECK(length(number)=6 AND number NOT GLOB '*[^0-9]*'),
  source_id TEXT UNIQUE NOT NULL,
  import_digest TEXT NOT NULL REFERENCES imports(digest),
  identity_state TEXT NOT NULL DEFAULT 'pending' CHECK(identity_state IN ('pending','verified','blocked'))
);
--> statement-breakpoint
CREATE TABLE transfers (
  operation TEXT PRIMARY KEY NOT NULL,
  payer TEXT NOT NULL REFERENCES accounts(number),
  recipient TEXT NOT NULL REFERENCES accounts(number),
  cents INTEGER NOT NULL CHECK(typeof(cents)='integer' AND cents>0),
  recorded_at TEXT NOT NULL,
  import_digest TEXT NOT NULL REFERENCES imports(digest),
  CHECK(payer<>recipient)
);
--> statement-breakpoint
CREATE INDEX transfers_by_payer ON transfers(payer, recorded_at);
--> statement-breakpoint
CREATE INDEX transfers_by_recipient ON transfers(recipient, recorded_at);
--> statement-breakpoint
CREATE TABLE reconciliation (
  account TEXT PRIMARY KEY NOT NULL REFERENCES accounts(number),
  source_balance INTEGER NOT NULL CHECK(typeof(source_balance)='integer'),
  ledger_balance INTEGER NOT NULL CHECK(typeof(ledger_balance)='integer'),
  checked_at TEXT NOT NULL
);
