CREATE TABLE personal_model_credentials (
  user_id TEXT NOT NULL REFERENCES team_users(id) ON DELETE CASCADE,
  model_id TEXT NOT NULL,
  model_name TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  iv TEXT NOT NULL,
  ciphertext TEXT NOT NULL,
  PRIMARY KEY (user_id, model_id)
);

-- An authenticated account also supplies binding material for device-only keys.
-- A copy of a browser profile alone cannot unlock another signed-in user's key.
CREATE TABLE personal_device_bindings (
  user_id TEXT PRIMARY KEY REFERENCES team_users(id) ON DELETE CASCADE,
  binding TEXT NOT NULL
);
