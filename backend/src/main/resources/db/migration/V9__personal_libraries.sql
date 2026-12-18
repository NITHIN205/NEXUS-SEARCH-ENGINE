-- Personal libraries: every account gets one private workspace of its own ("My documents"),
-- used whenever a signed-in user has not picked another workspace. Signed-out visitors see no documents.
ALTER TABLE vault_workspaces ADD COLUMN personal BOOLEAN NOT NULL DEFAULT FALSE;
CREATE UNIQUE INDEX uq_vault_workspaces_personal ON vault_workspaces (owner_id) WHERE personal;
