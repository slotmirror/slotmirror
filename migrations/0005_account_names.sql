-- A name the user gives an account, e.g. a team name. Null means the name derived from the address.
ALTER TABLE accounts ADD COLUMN display_name TEXT;
