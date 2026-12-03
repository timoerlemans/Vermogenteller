-- Interest and monthly payment of a debt; a debt has a loan exactly when interest_method is not NULL.
ALTER TABLE assets ADD COLUMN interest_method TEXT CHECK (interest_method IN ('nominal', 'effective'));
ALTER TABLE assets ADD COLUMN debit_day INTEGER CHECK (debit_day BETWEEN 0 AND 31);

CREATE TABLE loan_terms (
  user_id TEXT NOT NULL,
  asset_id TEXT NOT NULL,
  from_date TEXT NOT NULL,
  rate INTEGER NOT NULL CHECK (rate BETWEEN 0 AND 30000),
  payment_cents INTEGER NOT NULL CHECK (payment_cents >= 0),
  PRIMARY KEY (user_id, asset_id, from_date),
  FOREIGN KEY (user_id, asset_id) REFERENCES assets(user_id, id) ON DELETE CASCADE
);
