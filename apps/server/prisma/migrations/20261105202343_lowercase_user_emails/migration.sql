-- CR-01 gap closure backfill — email identity is canonical lowercase. The campusEmail
-- contract transform (packages/shared/src/schemas/auth.ts) and the otp.service entry
-- canonicalization enforce it for all new rows; this statement aligns pre-existing rows
-- so the D-12 ban-gate lookups and the admin-sync in/notIn legs match. OtpCode rows are
-- transient TTL data and intentionally untouched.
UPDATE "User" SET email = LOWER(email) WHERE email <> LOWER(email);
