-- Self-service accounts: people may create their own account (email + password, or Google) when the
-- server allows sign-up. `signup_method` records how an account was created: `admin` (db CLI),
-- `password` (self sign-up, email not verified) or `google` (Google verified the email).
ALTER TABLE users
  ADD COLUMN google_sub text UNIQUE,
  ADD COLUMN signup_method text NOT NULL DEFAULT 'admin'
    CHECK (signup_method IN ('admin', 'password', 'google'));
